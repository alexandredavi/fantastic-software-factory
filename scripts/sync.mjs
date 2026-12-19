#!/usr/bin/env node
// Deixa o working tree no branch padrão atualizado antes de uma etapa ler artefatos aprovados.
// Ex.: depois de abrir o gate do discovery você fica em docs/discovery; o merge acontece no GitHub;
// /fsf:prd precisa ler o discovery.md aprovado, da main atual.
//
// node sync.mjs [diretorio] [--to <branch>]  → JSON { ok, synced, blocking, branch, switched, updated, reason }
// blocking: true quando parou para não perder trabalho (mudanças não commitadas, divergência).
// Nunca descarta trabalho: com mudanças não commitadas em arquivos rastreados, não troca de branch.

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { git, print, parseArgs, noGithubActions } from "./lib.mjs";
import { resolveDefault } from "./status.mjs";

// to: branch de destino (padrão: o branch padrão). Use o branch do gate (ex.: docs/discovery) para revisar um PR aberto.
export function sync(cwd, { to } = {}) {
  if (!git(cwd, "rev-parse", "--is-inside-work-tree").ok) return { ok: true, synced: false, blocking: false, reason: "Não é um repositório git: siga lendo os arquivos do disco." };
  const def = resolveDefault(cwd); // faz git fetch quando há remoto
  const target = to ?? def.name;
  if (!target) return { ok: true, synced: false, blocking: false, reason: "Branch padrão não encontrado (repo sem commits?)." };
  const hasOrigin = git(cwd, "remote", "get-url", "origin").ok;
  const remoteRef = `origin/${target}`;
  const hasRemoteRef = hasOrigin && git(cwd, "rev-parse", "--verify", "--quiet", `refs/remotes/${remoteRef}`).ok;

  const current = git(cwd, "branch", "--show-current").out;
  const dirty = git(cwd, "status", "--porcelain", "--untracked-files=no").out;
  if (current !== target && dirty) {
    return { ok: true, synced: false, blocking: true, branch: current, reason: `Há mudanças não commitadas em ${current}; não troquei para ${target}. Commite ou guarde antes.`, dirty: dirty.split("\n") };
  }

  // Sessão num git worktree: o target está em outro checkout e não dá para trocar para ele aqui.
  const outro = current !== target ? worktreeDoBranch(cwd, target) : null;
  if (outro) {
    const ref = hasRemoteRef ? remoteRef : target;
    if (!git(cwd, "merge-base", "--is-ancestor", "HEAD", ref).ok) {
      return { ok: true, synced: false, blocking: true, branch: current, worktree: outro, reason: `${target} está em outro worktree (${outro}) e ${current} tem commits que ${ref} não tem; não mexi. Rode a etapa no worktree de ${target} ou leve o trabalho para lá.` };
    }
    const before = git(cwd, "rev-parse", "HEAD").out;
    const ff = git(cwd, "merge", "--ff-only", ref);
    if (!ff.ok) return { ok: true, synced: false, blocking: true, branch: current, worktree: outro, reason: `${target} está em outro worktree (${outro}) e não consegui avançar ${current} até ${ref}: ${ff.err}` };
    return { ok: true, synced: true, branch: current, switched: false, updated: git(cwd, "rev-parse", "HEAD").out !== before, worktree: outro, reason: `${target} está em outro worktree (${outro}); ${current} não tinha commits próprios e foi avançado até ${ref}.` };
  }

  let switched = false;
  if (current !== target) {
    const local = git(cwd, "rev-parse", "--verify", "--quiet", `refs/heads/${target}`).ok;
    if (!local && !hasRemoteRef) return { ok: false, error: `O branch ${target} não existe nem local nem em origin.` };
    const sw = local ? git(cwd, "switch", target) : git(cwd, "switch", "-c", target, noGithubActions() ? "--no-track" : "--track", remoteRef);
    if (!sw.ok) return { ok: false, error: `Não consegui trocar para ${target}: ${sw.err}` };
    switched = true;
  }

  let updated = false;
  if (hasRemoteRef) {
    const before = git(cwd, "rev-parse", "HEAD").out;
    const ff = git(cwd, "merge", "--ff-only", remoteRef);
    if (!ff.ok) return { ok: true, synced: false, blocking: true, branch: target, switched, reason: `${target} local divergiu de ${remoteRef}; não atualizei. Resolva manualmente.` };
    updated = git(cwd, "rev-parse", "HEAD").out !== before;
  }
  return { ok: true, synced: true, branch: target, switched, updated };
}

// Caminho de outro worktree que tem o branch em checkout, ou null.
function worktreeDoBranch(cwd, branch) {
  const lista = git(cwd, "worktree", "list", "--porcelain");
  if (!lista.ok) return null;
  const aqui = git(cwd, "rev-parse", "--show-toplevel").out.replace(/\\/g, "/").toLowerCase();
  for (const bloco of lista.out.split(/\r?\n\r?\n/)) {
    const caminho = /^worktree (.+)$/m.exec(bloco)?.[1];
    if (caminho && bloco.includes(`\nbranch refs/heads/${branch}`) && caminho.replace(/\\/g, "/").toLowerCase() !== aqui) return caminho;
  }
  return null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = parseArgs(process.argv.slice(2));
  const result = sync(resolve(args._[0] ?? process.cwd()), { to: typeof args.to === "string" ? args.to : undefined });
  print(result, result.ok ? 0 : 1);
}
