"use strict";
const $ = (id) => document.getElementById(id);
const KEY = "shohin_v1";
const EMPTY = { facilities: [], staff: [], items: [] };

// 端末に残す内容（入り直さなくて済む印・名前・施設・書きかけの文章）
let saved = { token: "", actor: "", facility: "", draft: "", fixes: {}, send_id: "", send_sig: "", data: EMPTY };
try { saved = Object.assign(saved, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (e) { console.warn(e); }

function save() {
    try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (e) { console.warn(e); }
}

let screen_name = "report";
let filter = "";
let show_history = false;
let history_items = null;
let busy = false;
let edit_done = null;
let toast_timer = 0;
let request_no = 0;
let applied_no = 0;

function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
}

function show_error(id, message) {
    $(id).textContent = message || "";
    $(id).hidden = !message;
}

// ---------- Google側とのやりとり ----------

async function call(action, extra) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 40000);
    const no = ++request_no;
    let res;
    try {
        const r = await fetch(API_URL, {
            method: "POST", credentials: "omit", signal: stop.signal,
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify(Object.assign({ action, token: saved.token, actor: saved.actor }, extra))
        });
        res = await r.json();
    } catch (e) {
        throw Object.assign(new Error("電波が悪いか、つながりませんでした。"), { code: "network" });
    } finally {
        clearTimeout(timer);
    }
    if (!res.ok) {
        if (res.code === "auth") { saved.token = ""; save(); render(); }
        if (res.code === "name") { saved.actor = ""; save(); render(); }
        throw Object.assign(new Error(res.message), { code: res.code });
    }
    // 遅れて届いた古い内容で、新しい内容を消さない
    if (res.facilities && no > applied_no) {
        applied_no = no;
        saved.data = { facilities: res.facilities, staff: res.staff, items: res.items };
        save();
    }
    return res;
}

async function refresh() {
    if (!saved.token || busy) return;
    try {
        if (screen_name === "list" && show_history) history_items = (await call("history", { facility: filter })).items;
        else await call("list");
        show_error("notice", "");
    } catch (e) {
        show_error("notice", e.code === "network" ? "つながりません。前回の内容を表示しています。" : e.message);
    }
    render();
}

// ---------- 最初の1回 ----------

$("word_form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    set_busy(true);
    show_error("login_error", "");
    try {
        saved.token = (await call("login", { word: $("word").value })).token;
        $("word").value = "";
        save();
    } catch (err) {
        show_error("login_error", err.message);
    }
    set_busy(false);
    render();
});
$("show_word").addEventListener("change", (e) => { $("word").type = e.target.checked ? "text" : "password"; });
$("me").addEventListener("click", () => { saved.actor = ""; save(); render(); });

function render_login() {
    const is_app = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
    const iphone = /iPhone|iPad/.test(navigator.userAgent);
    $("install_hint").hidden = Boolean(is_app || saved.token);
    $("install_hint").textContent = "先にホーム画面に追加してください。" + (iphone
        ? "共有ボタン（四角から上向きの矢印）→「ホーム画面に追加」の順に押します。" : "右上の「︙」→「ホーム画面に追加」の順に押します。") + "追加したアイコンから開いて、合言葉を入れます。";
    $("word_form").hidden = Boolean(saved.token);
    $("name_step").hidden = !saved.token;
    $("names").replaceChildren(...saved.data.staff.map((name) => {
        const b = el("button", "", name);
        b.type = "button";
        b.onclick = () => { saved.actor = name; save(); show_error("login_error", ""); render(); refresh(); };
        return b;
    }));
}

// ---------- 報告する ----------

// 直した内容は「元の文章＋何番目か」で覚え、続きを書き足しても消えないようにする
function get_preview() {
    const seen = {};
    return split_text(saved.draft).map((text) => {
        seen[text] = (seen[text] || 0) + 1;
        const key = text + "#" + seen[text];
        return Object.assign({ key, text, color: judge_color(text) }, saved.fixes[key]);
    }).filter((x) => !x.removed);
}

function render_report() {
    fill_select($("facility"), saved.data.facilities, saved.facility, "施設を選んでください");
    if ($("text").value !== saved.draft) $("text").value = saved.draft;
    const items = get_preview();
    $("preview").hidden = !items.length;
    $("preview_title").textContent = "この" + items.length + "件で送ります";
    $("preview_items").replaceChildren(...items.map((it) => {
        const card = el("div", "item");
        const b = make_body(it.text, it.color, [], "直す");
        b.onclick = () => open_editor(it, "この1件を消す",
            (text, color) => { saved.fixes[it.key] = { text, color }; draft_changed(); },
            () => { saved.fixes[it.key] = { removed: true }; draft_changed(); });
        card.append(b);
        return card;
    }));
    const waiting = sort_items(saved.data.items.filter((it) => it.facility === saved.facility));
    $("waiting").hidden = !waiting.length;
    $("waiting_items").replaceChildren(...waiting.map((it) => {
        const card = el("div", "item");
        card.append(make_body(it.text, it.color, [describe(it)]));
        return card;
    }));
}

function draft_changed() {
    show_error("send_error", "");
    $("send").textContent = "送る";
    save();
    render_report();
}

$("text").addEventListener("input", (e) => {
    saved.draft = e.target.value;
    if (!saved.draft.trim()) saved.fixes = {};
    draft_changed();
});
$("facility").addEventListener("change", (e) => { saved.facility = e.target.value; draft_changed(); refresh(); });
$("send").addEventListener("click", async () => {
    if (busy) return;
    if (!saved.facility) {
        show_error("send_error", "施設を選んでください。");
        $("facility").focus();
        return;
    }
    const items = get_preview().map(({ text, color }) => ({ text, color }));
    // 同じ内容の送り直しは同じ番号で送る（二重に載らない）
    const sig = JSON.stringify([saved.facility, items]);
    if (saved.send_sig !== sig) {
        saved.send_sig = sig;
        saved.send_id = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12) + "0000";
    }
    save();
    set_busy(true);
    $("send").textContent = "送っています…";
    show_error("send_error", "");
    try {
        await call("report", { facility: saved.facility, items, send_id: saved.send_id });
        Object.assign(saved, { draft: "", fixes: {}, send_id: "", send_sig: "" });
        save();
        $("send").textContent = "送る";
        show_toast(items.length + "件を送りました");
        scrollTo(0, 0);
    } catch (e) {
        $("send").textContent = "もう一度送る";
        show_error("send_error", "送れませんでした。書いた文章は残っています。" + e.message);
    }
    set_busy(false);
    render();
    if (!$("send_error").hidden) $("send").scrollIntoView({ block: "center" });
});

// ---------- 買い物リスト ----------

function sort_items(items) {
    const rank = { "赤": 0, "黄": 1, "": 2 };
    return items.slice().sort((a, b) => rank[a.color] - rank[b.color] || (a.reported_at < b.reported_at ? -1 : 1));
}

function short_date(t) {
    const m = /^\d+-(\d+)-(\d+)/.exec(t);
    return m ? Number(m[1]) + "/" + Number(m[2]) : t;
}

function san(name) { return /さん$/.test(name) ? name : name + "さん"; }

function describe(it) {
    const state = { "買い出し中": san(it.buyer) + "が買い出し中", "車にある": san(it.buyer) + "の車にある" }[it.state] || it.state;
    return state + "（" + short_date(it.reported_at) + " " + san(it.reporter) + "が報告）";
}

function make_body(text, color, lines, fix) {
    const b = el(fix ? "button" : "div", "body " + ({ "赤": "red", "黄": "yellow" }[color] || ""));
    if (fix) b.type = "button";
    const words = el("span", "words");
    const main = el("b");
    if (color) main.append(el("span", "tag", color === "赤" ? "ない" : "少ない"));
    main.append(text);
    words.append(main, ...lines.map((x) => el("small", "", x)));
    b.append(words);
    if (fix) b.append(el("span", "fix", fix));
    return b;
}

function make_card(it) {
    const card = el("article", "item");
    const body = make_body(it.text, it.color, [describe(it)], "直す");
    if (it.late_days) {
        body.firstChild.append(el("small", "late", "⚠ " + (it.state === "車にある" ? "車に積んだまま" : "未購入のまま") + it.late_days + "日たちました"));
    }
    body.onclick = () => open_editor(it, "この報告を削除する",
        (text, color) => act("edit", it, "直しました", null, { text, color }),
        () => act("delete", it, "削除しました", "undelete"));
    const row = el("div", "actions");
    const add = (label, main, run) => {
        const b = el("button", main ? "main" : "", label);
        b.type = "button";
        b.onclick = run;
        row.append(b);
    };
    if (it.state === "未購入") add("買いに行く", true, () => act("go", it, "「買い出し中」にしました", "undo", {}, "買い出し中"));
    if (it.state === "買い出し中" && it.buyer === saved.actor) add("買った", true, () => act("bought", it, "あなたの車にある扱いにしました", "undo", {}, "車にある"));
    add("補充した", it.state === "車にある", () => act("done", it, "補充済みにしました", "undo", {}, "補充済み"));
    if (it.state !== "未購入") add("元に戻す", false, () => act("undo", it, "元に戻しました", null, { from: it.state }));
    card.append(body, row);
    return card;
}

function make_history_card(it) {
    const card = el("article", "item");
    const row = el("div", "actions");
    const b = el("button", "", "元に戻す");
    b.type = "button";
    b.onclick = () => act("undo", it, "買い物リストに戻しました", null, { from: "補充済み" });
    row.append(b);
    card.append(make_body(it.text, it.color, [
        short_date(it.done_at) + " " + san(it.done_by) + "が補充", short_date(it.reported_at) + " " + san(it.reporter) + "が報告"
    ]), row);
    return card;
}

function render_list() {
    fill_select($("filter"), saved.data.facilities, filter, "すべての施設");
    $("history").textContent = show_history ? "買い物リストに戻る" : "履歴を見る";
    const source = show_history ? history_items || [] : sort_items(saved.data.items);
    const items = source.filter((it) => !filter || it.facility === filter);
    // シートから消された施設の物も、見えなくならないように最後に出す
    const order = [...new Set([...saved.data.facilities, ...items.map((it) => it.facility)])];
    const nodes = [];
    for (const name of order) {
        const mine = items.filter((it) => it.facility === name);
        if (mine.length) nodes.push(el("h2", "", name + "（" + mine.length + "件）"), ...mine.map(show_history ? make_history_card : make_card));
    }
    if (!nodes.length) {
        nodes.push(el("p", "empty", show_history ? (history_items ? "履歴はまだありません" : "読み込んでいます…") : "買う物はありません"));
    }
    $("list_items").replaceChildren(...nodes);
}

async function act(action, it, message, undo_action, extra, undo_from) {
    if (busy) return;
    set_busy(true);
    show_toast("記録しています…", null, true);
    try {
        await call(action, Object.assign({ id: it.id }, extra));
        if (show_history) history_items = (history_items || []).filter((x) => x.id !== it.id);
        show_error("notice", "");
        show_toast(message, undo_action && (() => act(undo_action, it, "元に戻しました", null, { from: undo_from })));
    } catch (e) {
        hide_toast();
        if (e.code === "conflict") {
            await call("list").catch(() => {});
            show_error("notice", e.message);
        } else {
            show_error("notice", "記録できませんでした。" + e.message + "もう一度押してください。");
        }
        scrollTo(0, 0);
    }
    set_busy(false);
    render();
}

$("filter").addEventListener("change", (e) => {
    filter = e.target.value;
    if (show_history) history_items = null;
    render();
    if (show_history) refresh();
});
$("history").addEventListener("click", () => { show_history = !show_history; history_items = null; render(); refresh(); });
$("reload").addEventListener("click", async () => {
    $("reload").textContent = "確認中…";
    await refresh();
    $("reload").textContent = "最新にする";
});

// ---------- 直す画面・お知らせ・共通 ----------

function open_editor(it, remove_label, on_save, on_remove) {
    if (busy) return;
    $("edit_text").value = it.text;
    for (const r of $("edit_form").elements.color) r.checked = r.value === it.color;
    $("edit_remove").textContent = remove_label;
    $("edit_remove").onclick = () => { $("editor").close(); on_remove(); };
    edit_done = on_save;
    $("editor").showModal();
}
$("edit_form").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = $("edit_text").value.replace(/[\r\n]+/g, " ").trim();
    if (!text) return;
    $("editor").close();
    edit_done(text, $("edit_form").elements.color.value);
});
$("edit_cancel").addEventListener("click", () => $("editor").close());

function show_toast(message, undo, stay) {
    clearTimeout(toast_timer);
    const [words, button] = $("toast").children;
    words.textContent = message;
    button.hidden = !undo;
    button.onclick = undo || null;
    $("toast").hidden = false;
    if (!stay) toast_timer = setTimeout(hide_toast, undo ? 8000 : 4000);
}
function hide_toast() { $("toast").hidden = true; }

function set_busy(on) {
    busy = on;
    for (const id of ["text", "facility", "send"]) $(id).disabled = on;
    $("word_form").querySelector("button").disabled = on;
    $("app").setAttribute("aria-busy", String(on));
}

function fill_select(select, names, value, first) {
    const list = value && !names.includes(value) ? names.concat(value) : names;
    select.replaceChildren(new Option(first, ""), ...list.map((n) => new Option(n, n)));
    select.value = value;
}

function go_to(name) {
    screen_name = name;
    show_history = false;
    show_error("notice", "");
    render();
    scrollTo(0, 0);
    refresh();
}
$("tab_report").addEventListener("click", () => go_to("report"));
$("tab_list").addEventListener("click", () => go_to("list"));

function render() {
    const ready = Boolean(saved.token && saved.actor);
    $("login").hidden = ready;
    $("app").hidden = !ready;
    if (!ready) return render_login();
    const is_list = screen_name === "list";
    $("title").textContent = is_list ? (show_history ? "履歴" : "買い物リスト") : "報告する";
    document.title = $("title").textContent;
    $("me").textContent = saved.actor;
    $("me").setAttribute("aria-label", saved.actor + "。押すと名前を選び直せます");
    $("report").hidden = is_list;
    $("list").hidden = !is_list;
    $("tab_report").setAttribute("aria-current", is_list ? "false" : "page");
    $("tab_list").setAttribute("aria-current", is_list ? "page" : "false");
    render_report();
    render_list();
}

document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
setInterval(() => { if (!document.hidden && screen_name === "list" && !show_history && !$("editor").open) refresh(); }, 60000);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch((e) => console.warn(e));
render();
refresh();
