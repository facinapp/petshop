import { render } from "preact";
import { App } from "./app";
import { Agendar } from "./public/agendar";
import { Landing } from "./public/landing";
import { Vitrine } from "./public/vitrine";
import "./styles.css";
import { voltarDoThelinkpays } from "./components/assinar-thelinkpays";

void voltarDoThelinkpays();

// Superfícies públicas e painel do dono (pet shop piloto):
//   /          landing da loja
//   /agendar   agendamento em 3 passos
//   /p/<slug>  página pública de um pet shop
//   /painel    painel do dono
const path = window.location.pathname;
if (path.startsWith("/agendar")) {
  render(<Agendar />, document.getElementById("app")!);
} else if (path.startsWith("/p/")) {
  render(<Vitrine />, document.getElementById("app")!);
} else if (path === "/" || path === "") {
  render(<Landing />, document.getElementById("app")!);
} else {
  render(<App />, document.getElementById("app")!);
}