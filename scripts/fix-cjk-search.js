#!/usr/bin/env node
/**
 * CJK search post-processor (FORE-12)
 *
 * 在 `mdbook build` 之后运行：node scripts/fix-cjk-search.js [book-dir]
 *
 * mdBook 内置搜索（elasticlunr 0.9.5, lang=English）的英文分词器会把连续中文
 * 当成整段畸形 token，索引里没有任何可用的中文词。documentStore 中的中文原文
 * 是完整的，所以本脚本做两件事：
 *
 * 1. 索引侧：把 documentStore 里 title/body/breadcrumbs 的 CJK 连续文本按
 *    两字滑窗（"架构师"→"架构/构师"，单字保留）以 tf 统计注入 elasticlunr
 *    的字符 trie 倒排索引；非 CJK 部分保持原索引不动。
 * 2. 查询侧：给 book/searcher.js 的三个调用点打补丁——查询串先经
 *    window.__cjkSearch 做 bigram 切分、teaser 分词改用 window.__cjkWords
 *    （helper 实现在 theme/custom.js，随页面加载）。
 *
 * 纯静态后处理，不引入任何运行时网络依赖。幂等：重复运行不会重复注入。
 * 任何锚点缺失/结构不符都会以非零码退出，让 CI 立即暴露 mdBook 版本漂移。
 */
"use strict";

const fs = require("fs");
const path = require("path");

const CJK = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;

// CJK 连续段 → bigram（长度 1 保留单字）；用 Map 保持插入顺序，仅用于计数
function cjkBigramCounts(text) {
  const counts = new Map();
  const runRe = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+/g;
  let m;
  while ((m = runRe.exec(text)) !== null) {
    const run = m[0];
    if (run.length === 1) {
      counts.set(run, (counts.get(run) || 0) + 1);
      continue;
    }
    for (let i = 0; i + 1 < run.length; i++) {
      const bg = run.substr(i, 2);
      counts.set(bg, (counts.get(bg) || 0) + 1);
    }
  }
  return counts;
}

// 向 elasticlunr 0.9.5 的字符 trie 注入 token：节点形如 {df, docs:{docId:{tf}}, <char>: 子节点}
function insertToken(root, token, docId, tf) {
  let node = root;
  for (const ch of token) {
    if (!(ch in node)) node[ch] = { df: 0, docs: {} };
    node = node[ch];
  }
  if (node.df > 0 && node.docs && node.docs[docId]) return 0; // 幂等
  node.df = (node.df || 0) + 1;
  if (!node.docs) node.docs = {};
  node.docs[docId] = { tf: tf };
  return 1;
}

function fixSearchIndex(bookDir) {
  const jsonPath = path.join(bookDir, "searchindex.json");
  const jsPath = path.join(bookDir, "searchindex.js");
  const data = JSON.parse(fs.readFileSync(jsonPath, "utf8"));

  const index = data.index;
  if (!index || index.version !== "0.9.5" || !index.documentStore || !index.documentStore.docs) {
    console.error(`fix-cjk-search: unexpected searchindex structure (version=${index && index.version})`);
    process.exit(1);
  }

  const fields = index.fields;
  const docs = index.documentStore.docs;
  let added = 0;
  for (const docId of Object.keys(docs)) {
    const doc = docs[docId];
    for (const field of fields) {
      const text = doc[field];
      if (!text) continue;
      for (const [token, tf] of cjkBigramCounts(text)) {
        added += insertToken(index.index[field].root, token, docId, tf);
      }
    }
  }

  fs.writeFileSync(jsonPath, JSON.stringify(data));
  // searchindex.js 与 .json 内容一致（searcher.js 先 fetch json，失败才回退 js）
  fs.writeFileSync(jsPath, "Object.assign(window.search, " + JSON.stringify(data) + ");");
  console.log(`fix-cjk-search: injected ${added} CJK bigram tokens into ${Object.keys(docs).length} docs x ${fields.length} fields`);
}

// 给 searcher.js 打查询侧补丁。每个锚点必须恰好出现一次（重复运行时补丁已
// 注入，锚点数为 0，视为已打补丁直接跳过）。
function patchSearcher(bookDir) {
  const p = path.join(bookDir, "searcher.js");
  let src = fs.readFileSync(p, "utf8");
  if (src.indexOf("__cjkSearch") !== -1) {
    console.log("fix-cjk-search: searcher.js already patched, skipping");
    return;
  }

  const replacements = [
    [
      "var results = searchindex.search(searchterm, search_options);",
      "var results = searchindex.search(window.__cjkSearch(searchterm), search_options); /* FORE-12 CJK bigram query */",
    ],
    [
      "var searchterms  = searchterm.split(' ');",
      "var searchterms  = window.__cjkSearch(searchterm).split(' '); /* FORE-12 CJK bigram teaser terms */",
    ],
    [
      "var words = sentences[sentenceindex].split(' ');",
      "var words = window.__cjkWords(sentences[sentenceindex]); /* FORE-12 CJK bigram teaser split */",
    ],
    // word 变为 [text, _, start, consumed, sep]（见 theme/custom.js __cjkWords）
    [
      "if (word.length > 0) {",
      "if (word[0].length > 0) { /* FORE-12: word = [text, _, start, consumed, sep] */",
    ],
    [
      "elasticlunr.stemmer(word).startsWith(stemmed_searchterms[searchtermindex])",
      "elasticlunr.stemmer(word[0]).startsWith(stemmed_searchterms[searchtermindex])",
    ],
    [
      "weighted.push([word, value, index]);",
      "weighted.push([word[0], value, word[2], word[3], word[4]]); /* FORE-12: keep advance+sep */",
    ],
    [
      "index = word[2] + word[0].length;\n            teaser_split.push(body.substring(word[2], index));",
      "index = word[2] + word[3]; /* FORE-12: advance (interior bigrams share one char) */\n            teaser_split.push(body.substring(word[2], index));",
    ],
    [
      "index += word.length;\n                index += 1; // ' ' or '.' if last word in sentence",
      "index += word[3];\n                index += word[4]; // ' ' or '.' if last word in sentence (0 inside a CJK bigram run)",
    ],
  ];

  for (const [anchor, replacement] of replacements) {
    const count = src.split(anchor).length - 1;
    if (count !== 1) {
      console.error(`fix-cjk-search: anchor found ${count} times (expected 1), mdBook version drift? Anchor:\n${anchor.slice(0, 80)}`);
      process.exit(1);
    }
    src = src.replace(anchor, replacement);
  }
  fs.writeFileSync(p, src);
  console.log("fix-cjk-search: patched searcher.js query + teaser paths");
}

function main() {
  const bookDir = process.argv[2] || "book";
  for (const f of ["searchindex.json", "searchindex.js", "searcher.js"]) {
    if (!fs.existsSync(path.join(bookDir, f))) {
      console.error(`fix-cjk-search: ${path.join(bookDir, f)} not found — run \`mdbook build\` first`);
      process.exit(1);
    }
  }
  fixSearchIndex(bookDir);
  patchSearcher(bookDir);
}

main();
