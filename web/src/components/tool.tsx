import { createContext, use, useRef, useState, type ReactNode } from "react";
import { usePhone } from "../lib/phone";
import { Icon, Modal, useDrag } from "./ui";

const Settings = createContext<(() => void) | null>(null);

/** 기초연습 도구의 틀. PC 는 두 칸으로 나란히, 휴대전화는 연습만 보이고 설정은 아래에서 올라온다 */
export function Tool({ cols, main, side, sideFirst, title = "연습 설정" }: { cols: string; main: ReactNode; side: ReactNode; sideFirst?: boolean; title?: string }) {
  const phone = usePhone(), [open, setOpen] = useState(false);
  if (!phone) return <div className={`grid items-start gap-6 [&>*]:min-w-0 ${cols}`}>{sideFirst ? <>{side}{main}</> : <>{main}{side}</>}</div>;
  return (
    <Settings value={() => setOpen(true)}>
      <div className="tool">{main}</div>
      {open && <Modal title={title} onClose={() => setOpen(false)}>{side}</Modal>}
    </Settings>
  );
}

/** 엄지로 누를 단추를 모은 줄. 휴대전화에서는 화면 아래에 붙고, 설정 단추가 함께 나온다 */
export function Dock({ children, className = "" }: { children: ReactNode; className?: string }) {
  const phone = usePhone(), open = use(Settings);
  if (!phone) return <div className={`flex flex-wrap items-center gap-2 ${className}`}>{children}</div>;
  return <div className="dock">{children}{open && <button className="dock-set" onClick={open}><Icon name="tools" size={20} />설정</button>}</div>;
}

/** 악보와 함께 보는 도구 칸. 휴대전화에서는 손잡이를 끌어 넓히거나 닫는다. 악보를 가리지 않아 음을 골라 가며 쓸 수 있다 */
export function BenchPanel({ className = "bench-panel", onClose, children }: { className?: string; onClose?: () => void; children: ReactNode }) {
  const phone = usePhone(), box = useRef<HTMLElement>(null), [tall, setTall] = useState(false);
  const drag = useDrag(box, () => (tall ? setTall(false) : onClose?.()), () => setTall(true));
  return (
    <aside ref={box} className={`${className} ${phone && tall ? "tall" : ""}`} aria-label="연습 도구">
      {phone && onClose && <div className="panel-grab" onPointerDown={drag}><button className="grab" aria-label={tall ? "도구 줄이기" : "도구 넓히기"} onClick={() => setTall(!tall)}><i className="grabber" /></button><button className="iconbtn text-muted" aria-label="도구 닫기" onClick={onClose}><Icon name="close" size={20} /></button></div>}
      {children}
    </aside>
  );
}

/** 휴대전화 연습 화면의 설정 단추. 지금 값이 그대로 이름이 되어 열지 않아도 알 수 있다 */
export const Pill = ({ name, children, onClick, on }: { name: string; children: ReactNode; onClick: () => void; on?: boolean }) => <button className="pill pill-set" aria-label={`${name} ${typeof children === "string" ? children : ""}`.trim()} aria-pressed={on} onClick={onClick}><small>{name}</small><b>{children}</b></button>;
