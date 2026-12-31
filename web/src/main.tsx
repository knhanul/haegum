import { createRoot } from "react-dom/client";
import { App } from "./app";
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "@fontsource/gowun-batang/700.css";
import "./styles.css";
import "./lib/look";

createRoot(document.getElementById("root")!).render(<App />);
