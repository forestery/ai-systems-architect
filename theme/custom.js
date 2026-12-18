// Mermaid diagram rendering for mdbook
(function () {
  "use strict";

  function renderMermaid() {
    // mdbook renders fenced code blocks as <code class="language-mermaid">
    var blocks = document.querySelectorAll("code.language-mermaid");
    if (blocks.length === 0) return;

    blocks.forEach(function (code) {
      var pre = code.parentElement;
      var content = code.textContent;

      // Create a div for mermaid to render into
      var div = document.createElement("div");
      div.className = "mermaid";
      div.textContent = content;

      // Replace the <pre><code> with the mermaid div
      pre.parentElement.replaceChild(div, pre);
    });

    // Initialize mermaid (loaded via additional-js)
    if (typeof mermaid !== "undefined") {
      mermaid.initialize({
        startOnLoad: false,
        theme: "neutral",
        securityLevel: "loose",
        flowchart: { useMaxWidth: true, htmlLabels: true },
      });
      mermaid.run();
    }
  }

  // Run after mdbook content is loaded
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", renderMermaid);
  } else {
    renderMermaid();
  }
})();

// ---------------------------------------------------------------------------
// CJK search support (FORE-12)
//
// mdBook 的内置搜索用 lunr/elasticlunr 的英文分词器：中文整段被当成畸形 token，
// 且查询侧的 trimmer 会把纯中文 token 清空（\w 不含 CJK）。索引侧由
// scripts/fix-cjk-search.js 在 build 后把 documentStore 里的中文按两字滑窗
// （bigram）注入倒排索引；本文件负责查询侧的三件事：
//
//   1. __cjkSearch: 搜索词做同样的 bigram 切分（"架构师"→"架构 构师"）
//   2. 替换 elasticlunr 的 trimmer，使 CJK token 不再被清空
//      （searcher.js 异步 fetch 索引后才 Index.load，此处打补丁一定生效）
//   3. __cjkWords / __cjkUnits: 供 searcher.js 的 teaser 打分循环使用，
//      把中文文本也按 bigram 展开，让摘要窗口和高亮命中真实词位置
//
// searcher.js 的三处调用点同样由 scripts/fix-cjk-search.js 在 build 后注入。
(function () {
  "use strict";

  // CJK 统一表意文字 + 扩展 A + 兼容表意文字
  var CJK = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
  var CJK_RUN = /(?:[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+|[^\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+)/g;

  // 把一段无空格文本切成检索单元：CJK 连续段按两字滑窗（架构师→架构/构师），
  // 单个 CJK 字保留为单字，非 CJK 段整体保留
  function cjkUnits(text) {
    var units = [];
    var m;
    CJK_RUN.lastIndex = 0;
    while ((m = CJK_RUN.exec(text)) !== null) {
      var run = m[0];
      if (CJK.test(run)) {
        if (run.length === 1) {
          units.push(run);
        } else {
          for (var i = 0; i + 1 < run.length; i++) {
            units.push(run.substr(i, 2));
          }
        }
      } else {
        units.push(run);
      }
    }
    return units;
  }

  // 查询变换：按 elasticlunr tokenizer 的分隔符（\s\-）切词后逐词 bigram 化
  window.__cjkSearch = function (query) {
    var tokens = String(query).toLowerCase().trim().split(/[\s\-]+/);
    var out = [];
    for (var i = 0; i < tokens.length; i++) {
      if (tokens[i]) out = out.concat(cjkUnits(tokens[i]));
    }
    return out.join(" ");
  };

  // teaser 打分用“词列表”：每项为 [文本, _, 起始偏移, 前进长度, 后随分隔符长度]。
  // bigram 滑窗相邻共享一个字：内部 bigram 只前进 1 个字（前 1 个字归它显示），
  // 末位 bigram 前进 2 个字；与原版按空格切词的偏移语义严格一致。
  window.__cjkWords = function (sentence) {
    var words = [];
    var pos = 0;
    var pieces = sentence.split(" ");
    for (var p = 0; p < pieces.length; p++) {
      var piece = pieces[p];
      var m;
      CJK_RUN.lastIndex = 0;
      var units = []; // [文本, 片内起始, 前进长度]
      while ((m = CJK_RUN.exec(piece)) !== null) {
        var run = m[0];
        if (CJK.test(run)) {
          if (run.length === 1) {
            units.push([run, m.index, 1]);
          } else {
            for (var i = 0; i + 1 < run.length; i++) {
              units.push([run.substr(i, 2), m.index + i, i + 2 === run.length ? 2 : 1]);
            }
          }
        } else {
          units.push([run, m.index, run.length]);
        }
      }
      for (var u = 0; u < units.length; u++) {
        var sep = u === units.length - 1 ? 1 : 0; // 原版每个空格词后 +1
        words.push([units[u][0], 0, pos + units[u][1], units[u][2], sep]);
      }
      pos += piece.length + 1; // 本词 + 后随分隔符
    }
    return words;
  };

  // elasticlunr 的 trimmer 用 \w 去除 token 两端，CJK 不属于 \w，中文查询
  // 会被清空。换成 CJK 感知版本；Index.load 时从 registeredFunctions 取引用，
  // 所以两处都要替换。
  if (typeof elasticlunr !== "undefined") {
    var NON_WORD_EDGE = /^[^\w\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+/;
    var cjkTrimmer = function (token) {
      if (token === null || token === undefined) return null;
      var trimmed = String(token)
        .replace(/^[^\w\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+/, "")
        .replace(/[^\w\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+$/, "");
      return trimmed === "" ? undefined : trimmed;
    };
    cjkTrimmer.label = "trimmer";
    elasticlunr.trimmer = cjkTrimmer;
    if (elasticlunr.Pipeline && elasticlunr.Pipeline.registeredFunctions) {
      elasticlunr.Pipeline.registeredFunctions.trimmer = cjkTrimmer;
    }
  }
})();
