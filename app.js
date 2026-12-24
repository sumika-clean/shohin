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
const picked = new Set();   // まとめて押すために選んだ物
const pending = [];         // 画面には出したが、まだ記録中の操作
let queue = Promise.resolve();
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

// 書き込みは押した順に1つずつ送る
function in_order(work) {
    const p = queue.then(work);
    queue = p.catch(() => {});
    return p;
}

async function refresh() {
    if (!saved.token || busy || pending.length) return;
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
    const waiting = sort_items(view_items().filter((it) => it.facility === saved.facility));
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
        await in_order(() => call("report", { facility: saved.facility, items, send_id: saved.send_id }));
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

// それぞれのボタンを押せる条件と、押した後の見え方
const STEPS = {
    go: { label: "買いに行く", to: "買い出し中", can: (it) => it.state === "未購入", next: (it) => ({ ...it, state: "買い出し中", buyer: saved.actor, late_days: 0 }) },
    bought: { label: "買った", to: "車にある", can: (it) => it.state === "買い出し中" && it.buyer === saved.actor, next: (it) => ({ ...it, state: "車にある", late_days: 0 }) },
    done: { label: "補充した", to: "補充済み", can: () => true, next: () => null }
};

function take_step(name, items) {
    const step = STEPS[name];
    const count = items.length > 1 ? items.length + "件を" : "";
    act(name, items, count + "「" + step.to + "」にしました", {}, step.next, { action: "undo", from: step.to });
}

function step_back(it) {
    return it.state === "車にある" ? { ...it, state: "買い出し中" } : { ...it, state: "未購入", buyer: "" };
}

function make_card(it) {
    const card = el("article", "item" + (picked.has(it.id) ? " picked" : ""));
    const body = make_body(it.text, it.color, [describe(it)], "直す");
    if (it.late_days) {
        body.firstChild.append(el("small", "late", "⚠ " + (it.state === "車にある" ? "車に積んだまま" : "未購入のまま") + it.late_days + "日たちました"));
    }
    body.onclick = () => open_editor(it, "この報告を削除する",
        (text, color) => act("edit", [it], "直しました", { text, color }, (x) => ({ ...x, text, color })),
        () => act("delete", [it], "削除しました", {}, () => null, { action: "undelete" }));
    const pick = el("label", "pick " + ({ "赤": "red", "黄": "yellow" }[it.color] || ""));
    const box = el("input");
    box.type = "checkbox";
    box.id = "pick_" + it.id;
    box.checked = picked.has(it.id);
    box.setAttribute("aria-label", it.text + "を選ぶ");
    box.onchange = () => {
        if (box.checked) picked.add(it.id); else picked.delete(it.id);
        render_list();
        const again = $("pick_" + it.id);
        if (again) again.focus({ preventScroll: true });
    };
    pick.append(box);
    const top = el("div", "top");
    top.append(pick, body);
    const row = el("div", "actions");
    const add = (label, main, run) => row.append(make_button(label, main, run));
    for (const name of ["go", "bought"]) if (STEPS[name].can(it)) add(STEPS[name].label, true, () => take_step(name, [it]));
    add("補充した", it.state === "車にある", () => take_step("done", [it]));
    if (it.state !== "未購入") add("元に戻す", false, () => act("undo", [it], "元に戻しました", { from: it.state }, step_back));
    card.append(top, row);
    return card;
}

function make_button(label, main, run) {
    const b = el("button", main ? "main" : "", label);
    b.type = "button";
    b.onclick = run;
    return b;
}

function pick_items(items, on) {
    for (const it of items) if (on) picked.add(it.id); else picked.delete(it.id);
    render_list();
}

// 選んでいる間は、下のメニューの代わりに、まとめて押すボタンを出す
function render_pick_bar(items) {
    const mine = items.filter((it) => picked.has(it.id));
    const on = mine.length > 0;
    $("pick_bar").hidden = !on;
    $("nav").hidden = on;
    $("app").classList.toggle("picking", on);
    $("pick_count").textContent = mine.length + "件を選択中";
    const buttons = ["go", "bought", "done"].map((name) => [name, mine.filter(STEPS[name].can)]).filter(([, list]) => list.length);
    $("pick_actions").replaceChildren(...buttons.map(([name, list]) =>
        make_button(STEPS[name].label + (list.length < mine.length ? list.length + "件" : ""), name !== "done" || buttons.length === 1, () => take_step(name, list))));
}
$("pick_stop").addEventListener("click", () => { picked.clear(); render_list(); });

function make_history_card(it) {
    const card = el("article", "item");
    const row = el("div", "actions");
    const b = el("button", "", "元に戻す");
    b.type = "button";
    b.onclick = () => act("undo", [it], "買い物リストに戻しました", { from: "補充済み" });
    row.append(b);
    card.append(make_body(it.text, it.color, [
        short_date(it.done_at) + " " + san(it.done_by) + "が補充", short_date(it.reported_at) + " " + san(it.reporter) + "が報告"
    ]), row);
    return card;
}

function render_list() {
    fill_select($("filter"), saved.data.facilities, filter, "すべての施設");
    $("history").textContent = show_history ? "買い物リストに戻る" : "履歴を見る";
    $("reload").textContent = pending.length ? "記録しています…" : "最新にする";
    const source = show_history ? history_items || [] : sort_items(view_items());
    const items = source.filter((it) => !filter || it.facility === filter);
    // 見えていない物を、選んだままにしない
    const shown = new Set(!show_history && screen_name === "list" ? items.map((it) => it.id) : []);
    for (const id of [...picked]) if (!shown.has(id)) picked.delete(id);
    // シートから消された施設の物も、見えなくならないように最後に出す
    const order = [...new Set([...saved.data.facilities, ...items.map((it) => it.facility)])];
    const nodes = [];
    let groups = 0;
    for (const name of order) {
        const mine = items.filter((it) => it.facility === name);
        if (!mine.length) continue;
        groups++;
        const head = el("div", "group");
        const title = el("h2", "", name);
        title.append(el("span", "nowrap", "（" + mine.length + "件）"));
        head.append(title);
        if (!show_history) {
            const all = mine.every((it) => picked.has(it.id));
            const b = make_button(all ? "選択を外す" : "全部選ぶ", false, () => pick_items(mine, !all));
            b.setAttribute("aria-label", name + "を" + b.textContent);
            head.append(b);
        }
        nodes.push(head, ...mine.map(show_history ? make_history_card : make_card));
    }
    const every = items.every((it) => picked.has(it.id));
    $("pick_all").hidden = show_history || groups < 2;
    $("pick_all").textContent = every ? "全施設の選択を外す" : "全施設の" + items.length + "件を選ぶ";
    $("pick_all").onclick = () => pick_items(items, !every);
    render_pick_bar(show_history ? [] : items);
    if (!nodes.length) {
        nodes.push(el("p", "empty", show_history ? (history_items ? "履歴はまだありません" : "読み込んでいます…") : "買う物はありません"));
    }
    $("list_items").replaceChildren(...nodes);
}

// 記録済みの内容に、記録中の操作を重ねた「今の見え方」
function view_items() {
    let items = saved.data.items;
    for (const op of pending) {
        for (const [id, after] of op.results) {
            const at = items.findIndex((it) => it.id === id);
            items = at < 0 ? items.concat(after || []) : [...items.slice(0, at), ...(after ? [after] : []), ...items.slice(at + 1)];
        }
    }
    return items;
}

// 押したらすぐ画面を変え、記録は裏で進める。記録できなかった物は元の見え方に戻して知らせる
async function act(action, items, message, extra, next, undo, before) {
    if (busy || !items.length) return;
    const op = { missed: [], failed: false, results: new Map(next ? items.map((it) => [it.id, next(it)]) : []) };
    pending.push(op);
    picked.clear();
    if (show_history) history_items = (history_items || []).filter((x) => !items.some((it) => it.id === x.id));
    show_error("notice", "");
    show_toast(message, undo && (() => act(undo.action, items, "元に戻しました", { from: undo.from }, (it) => it, null, op)));
    render();
    let problem = "";
    try {
        await in_order(async () => {
            // 元の操作ができていなかった物は、戻す必要がない
            const ids = items.map((it) => it.id).filter((id) => !before || !before.missed.includes(id));
            if (!ids.length) return;
            const missed = (await call(action, { ids, ...extra })).missed || [];
            op.missed = missed.map((x) => x.id);
            if (before && before.failed) return;
            problem = missed.map((x) => "「" + items.find((it) => it.id === x.id).text + "」" + x.message).join("\n");
        });
    } catch (e) {
        op.failed = true;
        problem = "記録できませんでした。" + e.message + "もう一度押してください。";
    }
    pending.splice(pending.indexOf(op), 1);
    if (problem) {
        hide_toast();
        show_error("notice", problem);
        scrollTo(0, 0);
    }
    render();
    if (op.failed) call("list").then(render).catch(() => {});
}

$("filter").addEventListener("change", (e) => {
    filter = e.target.value;
    if (show_history) history_items = null;
    render();
    if (show_history) refresh();
});
$("history").addEventListener("click", () => { show_history = !show_history; history_items = null; render(); refresh(); });
$("reload").addEventListener("click", async () => {
    if (pending.length) return;
    $("reload").textContent = "確認中…";
    await refresh();
    render();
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
