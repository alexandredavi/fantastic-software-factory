// O motor das sessões do painel (D2 do docs/painel.md): o Claude Agent SDK, a primeira dependência de runtime da
// fábrica. Ela fica FORA do plugin, numa pasta de cache do usuário, com a versão fixada: o plugin continua sem
// dependências (package.json) e o painel da P1 continua funcionando sem o motor.
//
// Pasta: FSF_PAINEL_MOTOR, ou o cache do sistema (~/.cache/fsf/painel-motor/<versão> no Linux,
// ~/Library/Caches/fsf/... no macOS, %LOCALAPPDATA%\fsf\... no Windows).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const SDK_PACOTE = "@anthropic-ai/claude-agent-sdk";
// Fixada: o painel conversa com o SDK por tipos que mudam entre versões. Atualizar é uma mudança da fábrica, com teste.
export const SDK_VERSAO = "0.3.353";

/** A pasta de cache do usuário para a fábrica (<cache>/fsf): o motor e o consumo da semana ficam nela. */
export function pastaDeCache(env = process.env, plataforma = process.platform) {
  const casa = env.HOME || env.USERPROFILE || homedir();
  const cache =
    plataforma === "win32" ? env.LOCALAPPDATA || join(casa, "AppData", "Local")
    : plataforma === "darwin" ? join(casa, "Library", "Caches")
    : env.XDG_CACHE_HOME || join(casa, ".cache");
  return join(cache, "fsf");
}

export function pastaDoMotor(env = process.env, plataforma = process.platform) {
  if (env.FSF_PAINEL_MOTOR) return env.FSF_PAINEL_MOTOR;
  return join(pastaDeCache(env, plataforma), "painel-motor", SDK_VERSAO);
}

const pastaDoPacote = (pasta) => join(pasta, "node_modules", ...SDK_PACOTE.split("/"));

/** { instalado, versao, pasta }: instalado só com a versão fixada (outra versão na pasta conta como não instalado). */
export function estadoDoMotor(env = process.env) {
  const pasta = pastaDoMotor(env);
  try {
    const pkg = JSON.parse(readFileSync(join(pastaDoPacote(pasta), "package.json"), "utf8"));
    return { instalado: pkg.version === SDK_VERSAO, versao: pkg.version ?? null, esperada: SDK_VERSAO, pasta };
  } catch {
    return { instalado: false, versao: null, esperada: SDK_VERSAO, pasta };
  }
}

/** Instala o SDK na pasta do motor com o npm. Só argumentos fixos: nada vem da página nem do produto. */
export function instalarMotor(env = process.env) {
  const antes = estadoDoMotor(env);
  if (antes.instalado) return { ok: true, jaInstalado: true, ...antes };
  const pasta = antes.pasta;
  mkdirSync(pasta, { recursive: true });
  const pkg = join(pasta, "package.json");
  if (!existsSync(pkg)) writeFileSync(pkg, `${JSON.stringify({ name: "fsf-painel-motor", private: true }, null, 2)}\n`);
  const args = ["install", "--no-audit", "--no-fund", "--save-exact", "--prefix", pasta, `${SDK_PACOTE}@${SDK_VERSAO}`];
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const r = spawnSync(npm, args, { cwd: pasta, env, encoding: "utf8", shell: process.platform === "win32", maxBuffer: 32 * 1024 * 1024 });
  const depois = estadoDoMotor(env);
  if (r.status !== 0 || !depois.instalado) {
    const saida = `${r.stderr ?? ""}\n${r.stdout ?? ""}`.trim() || String(r.error?.message ?? "");
    return { ok: false, ...depois, error: `npm install falhou (código ${r.status ?? "?"}): ${saida.slice(-1500)}` };
  }
  return { ok: true, jaInstalado: false, ...depois };
}

/** Carrega o SDK da pasta do motor. Lança erro com a instrução de instalar quando falta. */
export async function carregarSdk(env = process.env) {
  const estado = estadoDoMotor(env);
  if (!estado.instalado) {
    throw new Error(
      estado.versao
        ? `O motor das sessões está na versão ${estado.versao}, e o painel usa a ${SDK_VERSAO}. Rode /fsf:painel motor.`
        : "O motor das sessões não está instalado. Rode /fsf:painel motor.",
    );
  }
  const raiz = pastaDoPacote(estado.pasta);
  const pkg = JSON.parse(readFileSync(join(raiz, "package.json"), "utf8"));
  const entrada = pkg.exports?.["."]?.default ?? pkg.exports?.["."]?.import ?? pkg.main ?? "sdk.mjs";
  return import(pathToFileURL(join(raiz, entrada)).href);
}
