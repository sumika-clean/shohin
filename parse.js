"use strict";
// 文章を1つずつに分け、色を決める（AIは使わない）

function split_text(text) {
    return String(text).split(/[\r\n、。]+/).map((s) => s.trim()).filter(Boolean);
}

// 残りが少ないことを表す言葉
const YELLOW_WORDS = new RegExp([
    "少な", "少し", "すくな", "すこし", "わずか", "ちょっと", "残り[1-9一二三四五半]", "あと[1-9一二三四五半]",
    "(切れ|きれ)(そう|かけ)", "(なく|無く)な(りそう|りかけ|ってき)", "(なさ|無さ)そう", "足りな(さ)?そう",
    "もうすぐ", "そろそろ", "減って", "減り", "半分", "しか(ない|無い|なく|あり)",
    "(ほとんど|ほぼ|あまり|あんまり)(ない|無い|なし|あり)"
].join("|"));

// もう無いことを表す言葉。「滑らないマット」「つかない」などは拾わない
const RED_WORDS = new RegExp([
    "(^|[^かさたなばまらわけべえれめげせ])(ない|無い)(です|でし|よ|ね|ので|から|け|かも|みたい|と|っ|ん|状態|[\\s!…ー]|$)",
    "見(当た|つか)らない", "(なし|無し|ナシ)(です|でし)?[\\s!…]*$",
    "(なく|無く)な(っ|り)", "(切れ|きれ)(た|て|まし|ちゃ|です|でし|[\\s!…]|$)",
    "ありません", "ゼロ", "残り0", "空っぽ", "からっぽ", "空(です|でし|になっ|$)",
    "使い切", "足り(ない|ません)", "不足"
].join("|"));

function judge_color(text) {
    const t = String(text).normalize("NFKC")
        .replace(/[布端]切れ/g, "")
        .replace(/(問題|心配|異常)[はも]?(ない|無い|なし|ありません)/g, "")
        .replace(/(切れ|きれ|なくなっ|無くなっ)てい?(ない|ません)/g, "")
        .replace(/でき(ない|ません)/g, "");
    if (YELLOW_WORDS.test(t)) return "黄";
    if (RED_WORDS.test(t)) return "赤";
    return "";
}

if (typeof module !== "undefined") module.exports = { split_text, judge_color };
