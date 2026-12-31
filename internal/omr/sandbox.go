package omr

import (
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

// 밖에서 받은 악보를 여는 프로그램은 이 상자 안에서 돌린다.
// 작업 폴더에만 쓸 수 있고, 네트워크로 연결하지 못하며, 작업기의 비밀값이 든 환경과 프로세스를 볼 수 없다.
// 커널이 landlock 을 지원하지 않으면 컨테이너 격리(읽기 전용, 권한 없음, 외부 네트워크 없음)만 남는다.

const (
	sysLandlockCreate   = 444
	sysLandlockAddRule  = 445
	sysLandlockRestrict = 446

	fsExecute = 1 << 0
	fsWrite   = 1 << 1
	fsRead    = 1 << 2
	fsReadDir = 1 << 3
	fsTrunc   = 1 << 14
	fsIoctl   = 1 << 15
	netBind   = 1 << 0
	netDial   = 1 << 1
)

// Sandbox 는 `omr-worker sandbox <작업 폴더> <프로그램> ...` 로 다시 실행된 자신이 부른다. 돌아오지 않는다.
func Sandbox(args []string) error {
	if len(args) < 2 {
		return fmt.Errorf("sandbox: 인자가 모자랍니다")
	}
	dir, argv := args[0], args[1:]
	bin, err := exec.LookPath(argv[0])
	if err != nil {
		return err
	}
	runtime.LockOSThread() // 제한은 이 스레드에 걸리고 그대로 exec 로 넘어간다
	limit := func(res int, n uint64) { syscall.Setrlimit(res, &syscall.Rlimit{Cur: n, Max: n}) }
	limit(syscall.RLIMIT_CORE, 0)
	limit(syscall.RLIMIT_FSIZE, 400<<20)
	limit(syscall.RLIMIT_CPU, 15*60)
	if err := landlock(dir); err != nil {
		fmt.Fprintln(os.Stderr, "sandbox: landlock 없이 실행합니다:", err)
	}
	return syscall.Exec(bin, argv, os.Environ())
}

func landlock(dir string) error {
	abi, _, e := syscall.Syscall(sysLandlockCreate, 0, 0, 1)
	if e != 0 {
		return e
	}
	all := uint64(1<<13 - 1)
	if abi >= 2 {
		all |= 1 << 13
	}
	if abi >= 3 {
		all |= fsTrunc
	}
	if abi >= 5 {
		all |= fsIoctl
	}
	attr := struct{ FS, Net, Scope uint64 }{FS: all}
	size := uintptr(8)
	if abi >= 4 {
		attr.Net, size = netBind|netDial, 16
	}
	fd, _, e := syscall.Syscall(sysLandlockCreate, uintptr(unsafe.Pointer(&attr)), size, 0)
	if e != 0 {
		return e
	}
	defer syscall.Close(int(fd))
	allow := func(path string, access uint64) error {
		p, err := syscall.Open(path, 0x200000|syscall.O_CLOEXEC, 0) // O_PATH
		if err != nil {
			return nil // 없는 폴더는 건너뛴다
		}
		defer syscall.Close(p)
		var st syscall.Stat_t
		if syscall.Fstat(p, &st) == nil && st.Mode&syscall.S_IFMT != syscall.S_IFDIR {
			access &= fsExecute | fsWrite | fsRead | fsTrunc | fsIoctl // 파일에는 폴더 권한을 줄 수 없다
		}
		var rule [12]byte // 커널 구조체는 빈칸 없이 붙어 있다
		*(*uint64)(unsafe.Pointer(&rule[0])) = access & all
		*(*int32)(unsafe.Pointer(&rule[8])) = int32(p)
		if _, _, e := syscall.Syscall6(sysLandlockAddRule, fd, 1, uintptr(unsafe.Pointer(&rule[0])), 0, 0, 0); e != 0 {
			return fmt.Errorf("%s: %w", path, e)
		}
		return nil
	}
	for _, p := range []string{"/usr", "/lib", "/lib64", "/bin", "/opt", "/etc", "/proc/self", "/proc/sys", "/proc/cpuinfo", "/proc/meminfo", "/proc/stat", "/proc/filesystems", "/proc/version", "/sys", "/var/cache/fontconfig", "/tmp/.X11-unix"} {
		if err := allow(p, fsExecute|fsRead|fsReadDir); err != nil {
			return err
		}
	}
	for _, p := range append([]string{dir}, "/dev/null", "/dev/zero", "/dev/urandom", "/dev/random", "/dev/shm", "/dev/tty") {
		if err := allow(p, all); err != nil {
			return err
		}
	}
	if _, _, e := syscall.Syscall6(syscall.SYS_PRCTL, 38, 1, 0, 0, 0, 0); e != 0 { // no_new_privs
		return e
	}
	if _, _, e := syscall.Syscall(sysLandlockRestrict, fd, 0, 0); e != 0 {
		return e
	}
	return nil
}

// boxed 는 프로그램을 상자 안에서 돌릴 명령이다. 작업기의 환경은 넘기지 않는다.
func boxed(cmd *exec.Cmd, dir string, env ...string) {
	if self, err := os.Executable(); err == nil && os.Getenv("OMR_SANDBOX") != "off" {
		cmd.Args = append([]string{self, "sandbox", dir}, cmd.Args...)
		cmd.Path = self
	}
	cmd.Dir = dir
	cmd.Env = append(cleanEnv(), "HOME="+dir, "TMPDIR="+dir, "XDG_CONFIG_HOME="+dir, "XDG_DATA_HOME="+dir, "XDG_CACHE_HOME="+dir, "XDG_RUNTIME_DIR="+dir)
	cmd.Env = append(cmd.Env, env...)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
}

// Hide 는 같은 사용자로 도는 다른 프로그램이 /proc 으로 작업기의 환경과 메모리를 읽지 못하게 한다.
func Hide() { syscall.Syscall6(syscall.SYS_PRCTL, 4, 0, 0, 0, 0, 0) } // PR_SET_DUMPABLE

func cleanEnv() (out []string) {
	for _, k := range []string{"PATH", "LANG", "LC_ALL", "TZ", "_JAVA_OPTIONS"} {
		if v := os.Getenv(k); v != "" {
			out = append(out, k+"="+v)
		}
	}
	return
}

// screen 은 화면 없는 서버에서 변환기가 쓸 가상 화면이다. 한 번 띄워 계속 쓰고, 꺼졌으면 다시 띄운다.
type screen struct {
	name string
	cmd  *exec.Cmd
	dead chan struct{}
}

func (s *screen) up() (string, error) {
	if s.cmd != nil {
		select {
		case <-s.dead:
			s.cmd = nil
		default:
			return s.name, nil
		}
	}
	r, w, err := os.Pipe()
	if err != nil {
		return "", err
	}
	defer r.Close()
	cmd := exec.Command("Xvfb", "-displayfd", "3", "-screen", "0", "1024x768x24", "-nolisten", "tcp", "-noreset")
	cmd.ExtraFiles, cmd.Env = []*os.File{w}, cleanEnv()
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true, Pdeathsig: syscall.SIGTERM}
	err = cmd.Start()
	w.Close()
	if err != nil {
		return "", err
	}
	dead := make(chan struct{})
	go func() { cmd.Wait(); close(dead) }()
	b := make([]byte, 16)
	n, _ := r.Read(b)
	num, err := strconv.Atoi(strings.TrimSpace(string(b[:n])))
	if err != nil {
		cmd.Process.Kill()
		return "", fmt.Errorf("가상 화면을 띄우지 못했습니다")
	}
	s.name, s.cmd, s.dead = ":"+strconv.Itoa(num), cmd, dead
	return s.name, nil
}

// down 은 잠금 파일을 치울 시간을 준다. 바로 죽이면 다음 화면이 같은 번호를 두고 다툰다.
func (s *screen) down() {
	if s.cmd == nil {
		return
	}
	s.cmd.Process.Signal(syscall.SIGTERM)
	select {
	case <-s.dead:
	case <-time.After(3 * time.Second):
		s.cmd.Process.Kill()
	}
	s.cmd = nil
}
