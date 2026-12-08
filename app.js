"use strict";
const SB = "https://xnqhbicvmjzqxzqnatqp.supabase.co",
  KEY = "sb_publishable_mVvI7bFqNltSEXdX_qjPGw_zyK8v6Q4",
  START = "2026-11-22T03:00:00Z",
  defaults = [
    {
      id: "naty",
      kind: "feed",
      name: "Naty e Isa",
      url: "https://www.youtube.com/@natyeisa",
      from: "2026-11-22T03:00:00Z",
    },
    {
      id: "centavos",
      kind: "feed",
      name: "3 Centavos das NATISAS",
      url: "https://www.youtube.com/@3centavosdasnatisas",
      from: "2026-11-22T03:00:00Z",
    },
    {
      id: "fefoverso",
      kind: "feed",
      name: "FEFOVERSO",
      url: "https://www.youtube.com/channel/UCsRn5qhMgIK2qV_w6fG881Q",
      from: "2026-11-22T03:00:00Z",
    },
    {
      id: "ora",
      kind: "feed",
      name: "Ora Thiago",
      url: "https://www.youtube.com/channel/UCVpQ-xuvW2_wL9_usxWw2UQ",
      from: "2026-11-22T03:00:00Z",
    },
  ];
const $ = (id) => document.getElementById(id),
  esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    ),
  read = (k, d) => {
    try {
      return JSON.parse(localStorage.getItem(k)) ?? d;
    } catch {
      return d;
    }
  },
  safe = (s) => {
    try {
      const u = new URL(s);
      return u.protocol === "https:" ? u.href : "";
    } catch {
      return "";
    }
  },
  today = () =>
    new Intl.DateTimeFormat("sv-SE", {
      timeZone: "America/Bahia",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date()),
  date = (s) =>
    s
      ? new Date(
          s.length === 10 ? s + "T12:00:00-03:00" : s,
        ).toLocaleDateString("pt-BR", { timeZone: "America/Bahia" })
      : "—",
  duration = (s) =>
    s
      ? Math.floor(s / 3600)
        ? Math.floor(s / 3600) + "h " + Math.floor((s % 3600) / 60) + "min"
        : Math.round(s / 60) + "min"
      : "—";
let session = read("diva-session", null),
  items = {},
  page = "pending",
  filter = "all",
  fmt = "all",
  busy = false,
  syncing = false,
  edits = {},
  refreshing = null,
  err = "",
  last = "",
  noticeTimer;
function toast(t) {
  $("toast").textContent = t;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => ($("toast").textContent = ""), 4500);
}
function setSession(s) {
  session = s;
  if (s) localStorage.setItem("diva-session", JSON.stringify(s));
  else localStorage.removeItem("diva-session");
}
async function req(path, opt = {}) {
  const r = await fetch(SB + path, {
    signal: AbortSignal.timeout(45000),
    ...opt,
    headers: {
      apikey: KEY,
      "Content-Type": "application/json",
      ...(opt.headers || {}),
    },
  });
  const t = await r.text();
  let v;
  try {
    v = t ? JSON.parse(t) : null;
  } catch {
    throw Error("Resposta inválida do servidor");
  }
  if (!r.ok)
    throw Error(
      v?.error_description ||
        v?.message ||
        v?.error ||
        v?.msg ||
        "HTTP " + r.status,
    );
  return v;
}
async function token() {
  if (!session) throw Error("Entre na sua conta.");
  // outra aba do Divã pode já ter renovado a sessão
  const saved = read("diva-session", null);
  if (saved && saved.refresh_token !== session.refresh_token && saved.expires_at >= session.expires_at)
    session = saved;
  if (session.expires_at > Date.now() / 1000 + 90) return session.access_token;
  if (!refreshing)
    refreshing = req("/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      body: JSON.stringify({ refresh_token: session.refresh_token }),
    })
      .then((v) => {
        setSession({
          ...v,
          expires_at: v.expires_at || Date.now() / 1000 + v.expires_in,
        });
        return v.access_token;
      })
      .catch((e) => {
        // sessão não vale mais (saiu em outro app, ficou muito tempo parada…): volta para o login
        if (/refresh.?token|invalid.?grant|session/i.test(e.message)) {
          setSession(null);
          items = {};
          err = "Sua sessão expirou. Entre de novo para continuar.";
          render();
          throw Error(err);
        }
        throw e;
      })
      .finally(() => (refreshing = null));
  return refreshing;
}
async function api(path, opt = {}) {
  return req(path, {
    ...opt,
    headers: {
      Authorization: "Bearer " + (await token()),
      ...(opt.headers || {}),
    },
  });
}
function cache() {
  if (session)
    try {
      localStorage.setItem(
        "diva-cache:" + session.user.id,
        JSON.stringify(items),
      );
    } catch {}
}
async function pull() {
  const started = Date.now();
  const data = [];
  for (let offset = 0; ; offset += 500) {
    let rows = await api(
      "/rest/v1/diva_items?select=id,payload&order=id&limit=500&offset=" +
        offset,
    );
    data.push(...rows);
    if (rows.length < 500) break;
  }
  items = Object.fromEntries(data.map((x) => [x.id, x.payload]));
  // não deixa a busca apagar o que você salvou enquanto ela rodava
  for (const [id, e] of Object.entries(edits)) {
    if (e.t >= started - 5000) items[id] = e.x;
    else delete edits[id];
  }
  cache();
}
async function saveMany(rows) {
  if (!rows.length) return;
  for (let i = 0; i < rows.length; i += 100) {
    const batch = rows.slice(i, i + 100);
    await api("/rest/v1/diva_items?on_conflict=user_id,id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(
        batch.map((x) => ({
          user_id: session.user.id,
          id: x.id,
          payload: x,
          updated_at: new Date().toISOString(),
        })),
      ),
    });
    for (const x of batch) {
      items[x.id] = x;
      edits[x.id] = { x, t: Date.now() };
    }
    cache();
  }
}
function feeds() {
  return [
    ...defaults.map((x) => ({ ...x, ...items[x.id], from: START })),
    ...Object.values(items).filter(
      (x) => x.kind === "feed" && !defaults.some((d) => d.id === x.id),
    ),
  ].filter((x) => !x.deleted);
}
// formato: o que você marcou vale sempre; senão, título com # ou vídeo de até 3 min conta como vertical
function vertical(e) {
  if (e.format === "v") return true;
  if (e.format === "h") return false;
  if (e.auto === "v") return true;
  if (e.auto === "h") return false;
  return /#\S/.test(e.title || "") || !!(e.seconds && e.seconds <= 180);
}
// o YouTube só tem miniatura em pé (1080x1920) para vídeos verticais;
// nos horizontais ele devolve uma imagem cinza de 120x90
function probe(e) {
  return new Promise((ok) => {
    const i = new Image();
    i.onload = () =>
      ok(
        i.naturalHeight > i.naturalWidth
          ? "v"
          : i.naturalWidth <= 120
            ? "h"
            : i.naturalWidth > i.naturalHeight
              ? "h"
              : "",
      );
    i.onerror = () => ok("");
    setTimeout(() => ok(""), 10000);
    i.src =
      "https://i.ytimg.com/vi/" + encodeURIComponent(e.guid) + "/oardefault.jpg";
  });
}
let classifying = false;
async function classify() {
  if (classifying || !session) return;
  classifying = true;
  try {
    const todo = episodes().filter((e) => !e.auto && e.guid);
    const found = [];
    for (let i = 0; i < todo.length; i += 6) {
      const part = todo.slice(i, i + 6);
      const res = await Promise.all(part.map(probe));
      part.forEach((e, k) => res[k] && found.push([e.id, res[k]]));
    }
    const rows = found
      .filter(([id]) => items[id] && !items[id].auto)
      .map(([id, a]) => ({ ...items[id], auto: a }));
    if (rows.length) {
      await saveMany(rows);
      render();
    }
  } catch {
  } finally {
    classifying = false;
  }
}
function shown(e) {
  return (
    (filter === "all" || e.feed === filter) &&
    (fmt === "all" || (fmt === "v") === vertical(e))
  );
}
function episodes() {
  return Object.values(items)
    .filter((x) => x.kind === "episode")
    .sort((a, b) => b.date.localeCompare(a.date));
}
async function hash(s) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
    ),
    (x) => x.toString(16).padStart(2, "0"),
  ).join("");
}
async function sync() {
  if (!session || syncing) return;
  syncing = true;
  err = "";
  render();
  try {
    await pull();
    let count = 0,
      errors = [];
    await Promise.all(
      feeds().map(async (f) => {
        try {
          // vídeos que já têm duração e formato não precisam ser consultados de novo
          const known = episodes()
            .filter(
              (e) => e.feed === f.id && e.seconds,
            )
            .map((e) => e.guid);
          const ask = () =>
            api("/functions/v1/diva-youtube", {
              method: "POST",
              signal: AbortSignal.timeout(60000),
              body: JSON.stringify({
                url: f.url,
                from: f.from,
                filter: f.filter || "",
                known,
              }),
            });
          let data;
          try {
            data = await ask();
          } catch {
            await new Promise((ok) => setTimeout(ok, 3000));
            data = await ask();
          }
          const fresh = [],
            secs = [];
          for (const x of data.items || []) {
            const id = "ep:" + (await hash(f.id + "|" + x.guid));
            if (!items[id]) {
              const { vertical: _v, ...rest } = x;
              fresh.push({
                ...rest,
                id,
                kind: "episode",
                feed: f.id,
                podcast: f.name,
                status: "pending",
              });
              count++;
            } else if (!items[id].seconds && x.seconds) secs.push([id, x]);
          }
          // monta na hora de salvar, com a versão mais nova de cada vídeo
          await saveMany([
            ...fresh.filter((x) => !items[x.id]),
            ...secs
              .filter(([id]) => items[id])
              .map(([id, x]) => ({
                ...items[id],
                seconds: items[id].seconds || x.seconds || 0,
              })),
            {
              ...(items[f.id] || f),
              ...f,
              image: data.image || f.image || "",
              lastSync: new Date().toISOString(),
            },
          ]);
        } catch (e) {
          errors.push(f.name);
        }
      }),
    );
    last = new Date().toISOString();
    err = errors.length
      ? "O YouTube não respondeu agora para: " +
        errors.join(", ") +
        ". Tento de novo na próxima busca."
      : "";
    if (count) toast(count + " novo(s) vídeo(s)");
    else if (!err) toast("Tudo atualizado");
  } catch (e) {
    err = e.message;
  } finally {
    syncing = false;
    render();
  }
  classify();
}
function button(t, a, id = "", cls = "small") {
  return (
    '<button type="button" class="' +
    cls +
    '" data-act="' +
    esc(a) +
    '" data-id="' +
    esc(id) +
    '">' +
    esc(t) +
    "</button>"
  );
}
function link(t, url, cls = "small") {
  return (
    '<a class="btn ' +
    cls +
    '" href="' +
    esc(url) +
    '" target="_blank" rel="noopener noreferrer">' +
    esc(t) +
    "</a>"
  );
}
function cover(x) {
  const u = safe(x.image);
  return u
    ? '<img class="cover" src="' +
        esc(u) +
        '" alt="" loading="lazy" onerror="this.style.visibility=\'hidden\'">'
    : '<div class="cover" aria-hidden="true">▶</div>';
}
function total(e) {
  return Math.max(0, Number(e.seconds) || 0);
}
function position(e) {
  return Number.isFinite(e.progressSeconds)
    ? Math.max(0, e.progressSeconds)
    : e.status === "done"
      ? total(e)
      : 0;
}
function log(e) {
  return Array.isArray(e.listenLog)
    ? e.listenLog.map((x) => ({ ...x }))
    : e.status === "done" && e.watched && total(e)
      ? [{ date: e.watched, seconds: total(e) }]
      : [];
}
function minute(s) {
  return String(Math.round((s / 60) * 10) / 10).replace(".", ",");
}
function progress(e) {
  const n = position(e),
    t = total(e),
    pct = t ? Math.min(100, Math.round((n / t) * 100)) : 0;
  return (
    '<div class="listen-progress"><div class="row"><strong>' +
    (e.status === "done" ? "Concluído" : n ? "Em andamento" : "Não iniciado") +
    "</strong><small>" +
    minute(n) +
    " / " +
    (t ? minute(t) : "?") +
    " min" +
    (t ? " · " + pct + "%" : "") +
    '</small></div><progress max="' +
    (t || Math.max(1, n)) +
    '" value="' +
    (t ? Math.min(n, t) : 0) +
    '" aria-label="Progresso do vídeo"></progress><div class="row"><small>' +
    (t
      ? minute(Math.max(0, t - n)) + " min restantes"
      : "Duração total indisponível") +
    "</small><small>" +
    (e.lastListened ? "Última visualização " + date(e.lastListened) : "") +
    "</small></div></div>"
  );
}
function changePosition(e, n, day, forceDone = false) {
  const t = total(e),
    old = position(e);
  n = Math.max(0, Math.round(n));
  if (t) n = Math.min(t, n);
  const entries = log(e);
  let delta = n - old;
  if (delta > 0) {
    const i = entries.findIndex((x) => x.date === day);
    if (i >= 0) entries[i].seconds += delta;
    else entries.push({ date: day, seconds: delta });
  } else if (delta < 0) {
    let remaining = -delta;
    entries.sort((a, b) => a.date.localeCompare(b.date));
    for (let i = entries.length - 1; i >= 0 && remaining > 0; i--) {
      const take = Math.min(remaining, entries[i].seconds);
      entries[i].seconds -= take;
      remaining -= take;
    }
  }
  const clean = entries
    .filter((x) => x.seconds > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const done = forceDone || Boolean(t && n >= t);
  return {
    ...e,
    progressSeconds: n,
    listenLog: clean,
    lastListened: clean.at(-1)?.date || null,
    status: done ? "done" : "pending",
    watched: done ? (e.status === "done" && e.watched ? e.watched : day) : null,
  };
}
function editProgress(e) {
  const t = total(e),
    n = position(e);
  modal(
    "Registrar progresso",
    "<p>" +
      esc(e.title) +
      "</p>" +
      progress(e) +
      '<form id="listenform" data-id="' +
      esc(e.id) +
      '"><label for="listen-min">Minuto em que parei (total acumulado)</label><input id="listen-min" type="number" inputmode="decimal" min="0" ' +
      (t ? 'max="' + Math.ceil(t / 60) + '" ' : "") +
      'step="any" value="' +
      Math.round((n / 60) * 10) / 10 +
      '" required><div class="actions">' +
      [5, 10, 30]
        .map((v) => button("+" + v + " min", "addmin", String(v)))
        .join("") +
      '</div><label for="listen-date">Data em que assisti</label><input id="listen-date" type="date" max="' +
      today() +
      '" value="' +
      today() +
      '" required><p class="muted">Registre o minuto acumulado. Os botões somam minutos. Reduzir o valor corrige os registros mais recentes.</p><label for="video-duration">Duração total em minutos (se necessário)</label><input id="video-duration" type="number" min="0" step="any" value="' +
      (t ? (t / 60).toFixed(4) : "") +
      '"><label for="rating">Nota de 0 a 10 (opcional)</label><input id="rating" type="number" min="0" max="10" step="0.1" value="' +
      esc(e.rating ?? "") +
      '"><button type="submit" class="primary">Salvar progresso</button></form>',
  );
}
function card(e) {
  return (
    '<article class="card"><div class="episode">' +
    cover(e) +
    '<div class="grow"><span class="tag">' +
    esc(e.podcast) +
    (vertical(e) ? " · ▯ Vertical" : "") +
    "</span><h3>" +
    esc(e.title) +
    "</h3><small>" +
    date(e.date) +
    " · " +
    duration(e.seconds) +
    (e.status === "done" ? " · Assistido " + date(e.watched) : "") +
    (e.rating != null ? " · ★ " + esc(e.rating) + "/10" : "") +
    "</small></div></div>" +
    progress(e) +
    '<div class="actions">' +
    button("Registrar minutos", "progress", e.id, "small primary") +
    (e.status === "pending"
      ? button("✓ Assistido", "done", e.id) + button("Ignorar", "ignored", e.id)
      : button("Voltar às pendências", "pending", e.id)) +
    button(vertical(e) ? "▭ É horizontal" : "▯ É vertical", "format", e.id) +
    link(
      "▶ YouTube",
      safe(e.url) ||
        "https://www.youtube.com/watch?v=" + encodeURIComponent(e.guid),
    ) +
    "</div></article>"
  );
}
function stat(t, n) {
  return (
    '<div class="stat"><small>' + esc(t) + "</small><b>" + esc(n) + "</b></div>"
  );
}
function render() {
  if (!session) {
    $("nav").innerHTML = "";
    $("account").hidden = true;
    $("main").innerHTML =
      '<div class="card hero"><span class="eyebrow">Seu tempo, suas conversas</span><h1>Bem-vinda ao Divã.</h1><p>Acompanhe os vídeos novos dos seus canais favoritos.</p></div><form class="card" id="login"><h2>Entrar</h2><label for="email">E-mail</label><input id="email" type="email" autocomplete="email" required><label for="pass">Senha</label><input id="pass" type="password" autocomplete="current-password" required><p><button class="primary" type="submit">Entrar na minha conta</button></p><small>Use a mesma conta dos seus outros apps.</small><p class="error">' +
      esc(err) +
      "</p></form>";
    return;
  }
  $("account").hidden = false;
  const nav = [
    ["pending", "◉", "Novos"],
    ["history", "✓", "Histórico"],
    ["feeds", "▶", "Canais"],
    ["stats", "▥", "Estatísticas"],
  ];
  $("nav").innerHTML = nav
    .map(
      ([p, i, n]) =>
        '<button class="' +
        (p === page ? "active" : "") +
        '" data-act="go" data-id="' +
        p +
        '"><span>' +
        i +
        "</span>" +
        n +
        "</button>",
    )
    .join("");
  const all = episodes(),
    pending = all.filter((e) => e.status === "pending"),
    done = all.filter((e) => e.status === "done"),
    ignored = all.filter((e) => e.status === "ignored");
  let html = "";
  if (page === "pending" || page === "history") {
    const rows =
      page === "pending"
        ? [...pending].sort(
            (a, b) =>
              Number(position(b) > 0) - Number(position(a) > 0) ||
              b.date.localeCompare(a.date),
          )
        : all.filter((e) => e.status !== "pending");
    html =
      '<section class="card hero"><span class="eyebrow">' +
      (page === "pending" ? "Novos lançamentos" : "Sua trajetória") +
      "</span><h1>" +
      (page === "pending" ? "Na fila de vídeos" : "Histórico") +
      "</h1><p>" +
      (page === "pending"
        ? pending.length +
          " pendente(s) · " +
          pending.filter((e) => position(e) > 0).length +
          " em andamento"
        : done.length + " assistidos · " + ignored.length + " ignorados") +
      "</p>" +
      button(
        syncing ? "Atualizando…" : "↻ Buscar novidades",
        "sync",
        "",
        "small primary",
      ) +
      "<p><small>" +
      (last
        ? "Última busca: " +
          new Date(last).toLocaleString("pt-BR", { timeZone: "America/Bahia" })
        : "Somente a partir de 22/11/2026") +
      '</small></p></section><label for="filter">Canal</label><select id="filter"><option value="all">Todos</option>' +
      feeds()
        .map(
          (f) =>
            '<option value="' +
            esc(f.id) +
            '" ' +
            (f.id === filter ? "selected" : "") +
            ">" +
            esc(f.name) +
            "</option>",
        )
        .join("") +
      '</select><label for="fmt">Formato</label><select id="fmt">' +
      [
        ["all", "Todos"],
        ["h", "Horizontais (" + rows.filter((e) => !vertical(e)).length + ")"],
        ["v", "Verticais (" + rows.filter(vertical).length + ")"],
      ]
        .map(
          ([v, n]) =>
            '<option value="' +
            v +
            '"' +
            (v === fmt ? " selected" : "") +
            ">" +
            n +
            "</option>",
        )
        .join("") +
      "</select>" +
      rows
        .filter(shown)
        .map(card)
        .join("");
    if (!rows.filter(shown).length)
      html +=
        '<div class="card"><h2>' +
        (page === "pending" ? "Tudo em dia!" : "Nada por aqui ainda") +
        "</h2><p>" +
        (page === "pending"
          ? "Os novos vídeos aparecem assim que forem publicados e sincronizados."
          : "Os vídeos marcados como assistidos ou ignorados ficarão aqui.") +
        "</p></div>";
  }
  if (page === "feeds") {
    html =
      '<div class="row"><h1>Meus canais</h1>' +
      button("+ Adicionar", "add", "", "primary") +
      "</div>" +
      feeds()
        .map(
          (f) =>
            '<div class="card"><div class="episode">' +
            cover(f) +
            '<div class="grow"><h3>' +
            esc(f.name) +
            "</h3><small>" +
            episodes().filter((e) => e.feed === f.id && e.status === "pending")
              .length +
            " pendentes · Desde " +
            date(f.from) +
            "</small><p><small>" +
            (f.lastSync
              ? "Atualizado " + date(f.lastSync)
              : "Aguardando primeira busca") +
            "</small></p></div></div>" +
            (!defaults.some((d) => d.id === f.id)
              ? '<div class="actions">' +
                button("Parar de seguir", "remove", f.id) +
                "</div>"
              : "") +
            "</div>",
        )
        .join("") +
      '<p class="muted">Novos canais começam a ser acompanhados na data em que você os cadastrar.</p>';
  }
  if (page === "stats") {
    const m = today().slice(0, 7),
      y = today().slice(0, 4),
      month = done.filter((e) => e.watched?.startsWith(m)),
      year = done.filter((e) => e.watched?.startsWith(y)),
      sum = (a, prefix = "") =>
        a
          .flatMap(log)
          .filter((x) => x.date.startsWith(prefix))
          .reduce((n, x) => n + (x.seconds || 0), 0);
    html =
      '<h1>Estatísticas</h1><div class="grid">' +
      stat("Concluídos neste mês", month.length) +
      stat("Tempo assistido no mês", duration(sum(all, m))) +
      stat("Concluídos neste ano", year.length) +
      stat("Tempo assistido no ano", duration(sum(all, y))) +
      '</div><h2 style="margin-top:24px">Por canal</h2>' +
      feeds()
        .map(
          (f) =>
            '<div class="card row"><div><h3>' +
            esc(f.name) +
            "</h3><small>" +
            done.filter((e) => e.feed === f.id).length +
            " assistidos · " +
            duration(sum(all.filter((e) => e.feed === f.id))) +
            " assistidos</small></div>" +
            cover(f) +
            "</div>",
        )
        .join("") +
      '<p class="muted">Inclui minutos de vídeos ainda em andamento, contabilizados na data de cada registro. Vídeos antigos concluídos entram pela duração disponível.</p>';
  }
  $("main").innerHTML =
    (err ? '<p class="card error" role="alert">' + esc(err) + "</p>" : "") +
    html;
  const sel = $("filter");
  if (sel) sel.value = filter;
}
function modal(t, body) {
  $("modal").innerHTML =
    '<div class="row"><h2>' +
    esc(t) +
    "</h2>" +
    button("✕", "close") +
    "</div>" +
    body;
  $("modal").showModal();
}
async function init() {
  if (!session) {
    render();
    return;
  }
  items = read("diva-cache:" + session.user.id, {});
  render();
  classify();
  await sync();
}
document.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (e.target.id === "listenform") {
    if (busy) {
      toast("Aguarde, salvando…");
      return;
    }
    const old = items[e.target.dataset.id],
      value = Number($("listen-min").value),
      day = $("listen-date").value;
    if (!old || !Number.isFinite(value) || value < 0 || !day || day > today()) {
      toast("Informe minutos e data válidos");
      return;
    }
    busy = true;
    try {
      let n = Math.round(value * 60);
      if (total(old) && value >= Math.round((total(old) / 60) * 10) / 10)
        n = total(old);
      const dur = Number($("video-duration").value) * 60;
      const rated = $("rating").value;
      const base = {
        ...old,
        seconds: dur > 0 ? Math.round(dur) : old.seconds,
        rating: rated === "" ? null : Number(rated),
      };
      await saveMany([
        changePosition(
          base,
          n,
          day,
          old.status === "done" && n === position(old),
        ),
      ]);
      $("modal").close();
      render();
      toast("Progresso salvo");
    } catch (x) {
      toast("Não foi salvo: " + x.message);
    } finally {
      busy = false;
    }
    return;
  }
  if (e.target.id === "login") {
    err = "";
    try {
      const s = await req("/auth/v1/token?grant_type=password", {
        method: "POST",
        body: JSON.stringify({
          email: $("email").value,
          password: $("pass").value,
        }),
      });
      setSession({
        ...s,
        expires_at: s.expires_at || Date.now() / 1000 + s.expires_in,
      });
      await init();
    } catch (x) {
      err = x.message;
      render();
    }
  }
  if (e.target.id === "newfeed") {
    if (busy) {
      toast("Aguarde, salvando…");
      return;
    }
    const name = $("name").value.trim(),
      url = safe($("rss").value);
    if (!name || !url) {
      toast("Informe um nome e link HTTPS do canal");
      return;
    }
    if (feeds().some((f) => f.url === url)) {
      toast("Canal já cadastrado");
      return;
    }
    busy = true;
    try {
      const from = new Date().toISOString();
      const data = await api("/functions/v1/diva-youtube", {
        method: "POST",
        body: JSON.stringify({ url, from }),
      });
      await saveMany([
        {
          id: crypto.randomUUID(),
          kind: "feed",
          name,
          url,
          from,
          image: data.image || "",
          lastSync: from,
        },
      ]);
      $("modal").close();
      toast("Canal salvo");
      render();
    } catch (x) {
      toast(x.message);
    } finally {
      busy = false;
    }
  }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "filter") {
    filter = e.target.value;
    render();
  }
  if (e.target.id === "fmt") {
    fmt = e.target.value;
    render();
  }
});
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const a = b.dataset.act,
    id = b.dataset.id;
  if (a === "go") {
    page = id;
    filter = "all";
    fmt = "all";
    render();
    window.scrollTo(0, 0);
    return;
  }
  if (a === "addmin") {
    const field = $("listen-min");
    if (field) {
      const t = total(items[$("listenform").dataset.id]);
      const val = (Number(field.value) || 0) + Number(id);
      field.value = t ? Math.min(Math.ceil(t / 60), val) : val;
    }
    return;
  }
  if (a === "progress" && items[id]) {
    editProgress(items[id]);
    return;
  }
  if (a === "close") {
    $("modal").close();
    return;
  }
  if (a === "sync") {
    await sync();
    return;
  }
  if (a === "account") {
    modal(
      "Minha conta",
      "<p>" +
        esc(session?.user?.email || "") +
        "</p>" +
        button("Sair", "logout", "", "primary"),
    );
    return;
  }
  if (a === "logout") {
    if (busy) {
      toast("Aguarde, salvando…");
      return;
    }
    try {
      await api("/auth/v1/logout?scope=local", { method: "POST" });
    } catch {}
    setSession(null);
    items = {};
    err = "";
    $("modal").close();
    render();
    return;
  }
  if (a === "add") {
    modal(
      "Adicionar canal",
      '<form id="newfeed"><label for="name">Nome</label><input id="name" required><label for="rss">Link do canal no YouTube</label><input id="rss" type="url" required placeholder="https://…"><p><small>Use o endereço do canal no YouTube, com @identificador ou /channel/UC. Novos canais começam a partir do cadastro.</small></p><button class="primary" type="submit">Adicionar</button></form>',
    );
    return;
  }
  if (!session || busy) {
    toast("Aguarde, salvando…");
    return;
  }
  if (a === "remove") {
    if (
      !confirm(
        "Parar de buscar novos vídeos deste canal? O histórico será mantido.",
      )
    )
      return;
    busy = true;
    try {
      await saveMany([{ ...items[id], deleted: true }]);
      toast("Canal removido");
      render();
    } catch (x) {
      toast(x.message);
    } finally {
      busy = false;
    }
    return;
  }
  if (a === "format" && items[id]) {
    busy = true;
    try {
      const old = items[id];
      await saveMany([{ ...old, format: vertical(old) ? "h" : "v" }]);
      render();
      toast(vertical(items[id]) ? "Marcado como vertical" : "Marcado como horizontal");
    } catch (x) {
      toast("Não foi salvo: " + x.message);
    } finally {
      busy = false;
    }
    return;
  }
  if (["done", "ignored", "pending"].includes(a) && items[id]) {
    busy = true;
    try {
      const old = items[id];
      let next =
        a === "done"
          ? changePosition(old, total(old) || position(old), today(), true)
          : { ...old, status: a, watched: null };
      await saveMany([next]);
      render();
      toast("Salvo com sucesso");
    } catch (x) {
      toast("Não foi salvo: " + x.message);
    } finally {
      busy = false;
    }
  }
});
document.addEventListener("visibilitychange", () => {
  if (
    !document.hidden &&
    session &&
    (!last || Date.now() - Date.parse(last) > 15 * 60000)
  )
    sync();
});
setInterval(() => {
  if (!document.hidden && session) sync();
}, 30 * 60000);
if ("serviceWorker" in navigator)
  navigator.serviceWorker.register("./sw.js").catch(() => {});
init();
