# 누니 ID 연동

## 확인한 근거

| 내용 | 근거(저장소와 경로) |
|---|---|
| OIDC Authorization Code, PKCE S256, `state`, `nonce` 필수. 주소와 토큰 규격 | nuni-id `docs/INTEGRATION_GUIDE.md`, `server/src/oidc/routes.mjs` |
| 서버형 클라이언트의 요청, 검증, 세션 처리 관례 | www `src/auth/oidc.ts`, `src/auth/routes.ts`, `src/auth/sessions.ts` |
| 설정 키 이름 | www `.env.example` |

- 사용자를 가리키는 고정 값은 ID 토큰의 `sub`(UUID) 입니다. 이메일은 오지 않습니다. 이 앱은 `sub` 를 `NUNI_MUSIC_OWNER_ID` 와 정확히 비교합니다.
- 소유자가 아니어도 서명된 ID 토큰의 `platform_admin` 이 `true` 이면 로그인할 수 있습니다. 브랜드 관리자(`brand_role`)는 해당하지 않습니다. 관리자 여부는 로그인할 때 확인하므로, 권한을 거두면 이미 로그인한 세션은 최대 14일 뒤에 막힙니다. 바로 막으려면 앱을 멈추고 DB 의 `sessions` 를 비웁니다.
- 진도, 메모, 교재 위치, 화면 설정은 계정마다 따로 저장합니다. 과정, 강의, 교재 연결, 스캔은 함께 쓰며 관리자도 고칠 수 있습니다.
- ID 토큰은 RS256 서명, 발급자, 대상, 만료, `nonce`, `at_hash`, `brand_id` 를 모두 확인합니다. 표준 클라이언트로 `coreos/go-oidc` 를 씁니다.
- 받은 토큰은 저장하지 않습니다. 갱신 토큰은 받은 즉시 폐기합니다.
- 누니 ID 에는 다른 서비스로 로그아웃을 알리는 기능이 없습니다. 그래서 www 회원 로그인과 같이 앱 세션을 14일 동안 따로 유지합니다. 누니 ID 가 잠시 멈춰도 이미 로그인한 화면은 계속 쓸 수 있고, 새 로그인만 막힙니다.
- 로그아웃하면 앱 세션을 지우고 누니 ID 의 로그아웃 주소로 이동합니다.

## 등록할 항목(아직 등록하지 않음)

| 항목 | 값 |
|---|---|
| client_id | `nuni-music-web` |
| 브랜드 / 종류 | `nuni` / web, 자사 앱(first party) |
| 로그인 뒤 돌아올 주소 | `https://music.nuni.co.kr/auth/nuni/callback` |
| 로그아웃 뒤 돌아올 주소 | `https://music.nuni.co.kr/` |

등록은 nuni-id 의 `scripts/admin.mjs create-client` 로 합니다. 도메인을 바꾸면 두 주소와 `PUBLIC_ORIGIN` 을 함께 바꿉니다. 발급된 비밀값과 소유자 회원 ID 는 서버의 `.env` 에만 적습니다.

## 막는 방식

- 필수 설정이 하나라도 비면 로그인과 자료가 모두 503 입니다. 로그인 화면에는 설정이 끝나지 않았다고만 나옵니다.
- 다른 회원이 로그인하면 DB 에 아무것도 남기지 않고 로그인 화면에서 안내합니다. 자동으로 다시 이동하지 않으므로 무한 이동이 생기지 않습니다.
- 시험용 가짜 누니 ID 는 시험 코드에만 있고, 운영 실행 파일에 들어가지 않는지 자동 시험이 확인합니다.
