import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
  applyTranslations,
  TranslationHistory,
} from "translation-core/fixed-translations";
import { resolveDictionary } from "translation-core/translation-catalog";
import { pageDictionaryNames } from "translation-core/page-dictionaries";
const catalog = JSON.parse(
  await readFile("translations/ko.messages.json", "utf8"),
);
async function translate(
  document: Document,
  path: string,
  history: TranslationHistory,
) {
  for (const name of pageDictionaryNames(path)) {
    const dictionary = JSON.parse(
      await readFile(`translations/ko/${name}.json`, "utf8"),
    );
    applyTranslations(
      document,
      resolveDictionary(dictionary, catalog, document).translations,
      history,
    );
  }
}
for (const tag of ["div", "span"]) {
  test(`contest navigation translates split link/text in ${tag} without changing problem options`, async () => {
    const dom = new JSDOM(
      `<main id="content"><${tag}><a href="/contests/94">コンテスト</a>の他の問題:<span id="contest-problem-selector-wrapper"><select><option>✅ A. No.172 UFOを捕まえろ</option></select></span></${tag}></main>`,
    );
    try {
      const d = dom.window.document;
      const link = d.querySelector("a")!;
      const option = d.querySelector("option")!;
      const history = new TranslationHistory();
      await translate(
        d,
        tag === "div" ? "/problems/no/173" : "/problems/no/173/submissions",
        history,
      );
      assert.equal(link.textContent, "대회");
      assert.equal(link.nextSibling?.textContent, "의 다른 문제:");
      assert.equal(link.getAttribute("href"), "/contests/94");
      assert.equal(d.querySelector("option"), option);
      assert.equal(option.textContent, "✅ A. No.172 UFOを捕まえろ");
      history.restore();
      assert.equal(link.textContent, "コンテスト");
      assert.equal(link.nextSibling?.textContent, "の他の問題:");
    } finally {
      dom.window.close();
    }
  });
}

test("homepage problem-page arrow translates without changing destination and restores", async () => {
  const dom = new JSDOM(
    '<main id="content"><div class="next-event-card"><div class="nec-link"><a href="/problems/14023">問題ページ →</a></div></div><pre>問題ページ →</pre></main>',
  );
  try {
    const history = new TranslationHistory(),
      doc = dom.window.document;
    await translate(doc, "/", history);
    assert.equal(doc.querySelector("a")!.textContent, "문제 페이지 →");
    assert.equal(
      doc.querySelector("a")!.getAttribute("href"),
      "/problems/14023",
    );
    assert.equal(doc.querySelector("pre")!.textContent, "問題ページ →");
    history.restore();
    assert.equal(doc.querySelector("a")!.textContent, "問題ページ →");
  } finally {
    dom.window.close();
  }
});

test("reported release and submission links translate across IDs without changing destinations or code", async () => {
  for (const id of [1185715, 42]) {
    const dom = new JSDOM(
      `<main id="content"><div class="next-event-card" data-open="2026-09-14T16:00:00+09:00"><div class="nec-type">次の単発公開</div><div class="nec-countdown">5:00</div></div><div style="margin-top: 30px"><a href="/challenge/new/${id}">このコードへのチャレンジ（β）</a></div><a href="/submissions/${id}/print/out/challenge01.txt" class="stdout-hover-tooltip">標準出力</a><a href="/problems/no/${id}/testcase.zip">テストケース一括ダウンロード</a><pre>次の単発公開 標準出力 テストケース一括ダウンロード</pre></main>`,
    );
    try {
      const doc = dom.window.document,
        history = new TranslationHistory();
      const original = doc.querySelector("main")!.innerHTML;
      const links = [...doc.querySelectorAll("a")];
      const hrefs = links.map((a) => a.getAttribute("href"));
      await translate(doc, "/", history);
      await translate(doc, `/submissions/${id}`, history);
      await translate(doc, `/problems/no/${id}`, history);
      assert.equal(
        doc.querySelector(".nec-type")!.textContent,
        "다음 개별 문제 공개",
      );
      assert.deepEqual(
        links.map((a) => a.textContent),
        [
          "이 코드에 대한 챌린지(β)",
          "표준 출력",
          "테스트 케이스 일괄 다운로드",
        ],
      );
      assert.deepEqual(
        links.map((a) => a.getAttribute("href")),
        hrefs,
      );
      assert.equal(doc.querySelector(".nec-countdown")!.textContent, "5:00");
      assert.equal(
        doc.querySelector(".next-event-card")!.getAttribute("data-open"),
        "2026-09-14T16:00:00+09:00",
      );
      assert.equal(
        doc.querySelector("pre")!.textContent,
        "次の単発公開 標準出力 テストケース一括ダウンロード",
      );
      history.restore();
      assert.equal(doc.querySelector("main")!.innerHTML, original);
    } finally {
      dom.window.close();
    }
  }
});
test("challenge detail route loads its dictionary and preserves timestamp values", async () => {
  const dom = new JSDOM(
    '<main id="content"><p>提出日時 2026-02-05 18:04:05</p><button class="btn btn-danger">チャレンジをキャンセル</button></main>',
  );
  try {
    await translate(
      dom.window.document,
      "/challenge/792",
      new TranslationHistory(),
    );
    assert.equal(
      dom.window.document.querySelector("p")!.textContent,
      "제출 일시 2026-02-05 18:04:05",
    );
    assert.equal(
      dom.window.document.querySelector("button")!.textContent,
      "챌린지 취소",
    );
  } finally {
    dom.window.close();
  }
});

for (const crown of ["", " 👑", " <i>👑</i>"]) {
  test(`challenge user label preserves optional crown ${JSON.stringify(crown)}`, async () => {
    const dom = new JSDOM(
      `<main id="content"><form id="submit_form">チャレンジしたユーザー${crown}</form></main>`,
    );
    try {
      const form = dom.window.document.querySelector("form")!;
      const icon = form.querySelector("i");
      const history = new TranslationHistory();
      await translate(dom.window.document, "/challenge/792", history);
      assert.equal(form.textContent, `챌린지한 사용자${crown ? " 👑" : ""}`);
      assert.equal(form.querySelector("i"), icon);
      history.restore();
      assert.equal(
        form.textContent,
        `チャレンジしたユーザー${crown ? " 👑" : ""}`,
      );
    } finally {
      dom.window.close();
    }
  });
}

test("editorial section heading uses the approved UI translation", async () => {
  const dom = new JSDOM(
    '<main id="content"><div><div class="block"><h4 class="shadow">解説</h4><p>解説の本文</p></div></div></main>',
  );
  try {
    await translate(
      dom.window.document,
      "/problems/no/1/editorial",
      new TranslationHistory(),
    );
    assert.equal(dom.window.document.querySelector("h4")!.textContent, "해설");
    assert.equal(
      dom.window.document.querySelector("p")!.textContent,
      "解説の本文",
    );
  } finally {
    dom.window.close();
  }
});

test("mobile navigation and AI difficulty labels translate while keeping filters and code unchanged", async () => {
  const dom = new JSDOM(
    `<input id="mobile-nav-toggle" aria-label="メニューを開閉する"><a id="mobile-home" href="/" aria-label="yukicoder トップページ"></a><label id="tabs-menu-button"><input id="tabs-menu-toggle" aria-label="その他のタブを開閉する"><span>その他</span></label><main id="content"><table><tr><th>AI推定難易度</th><td class="col-ai-rating" data-label="AI推定難易度">1050</td></tr></table><select><option value="ai_rating_asc" selected>AI推定難易度が低い順</option></select><input name="no" value="42" placeholder="以降" aria-label="No.(以降)"><input name="no_to" value="100" placeholder="以前" aria-label="No.(以前)"><pre>AI推定難易度</pre></main>`,
  );
  try {
    const d = dom.window.document;
    const before = d.body.innerHTML;
    const history = new TranslationHistory();
    await translate(d, "/problems", history);
    assert.equal(d.querySelector("th")!.textContent, "AI 추정 난이도");
    assert.equal(
      d.querySelector("td")!.getAttribute("data-label"),
      "AI 추정 난이도",
    );
    assert.equal(d.querySelector("td")!.textContent, "1050");
    assert.equal(
      d.querySelector<HTMLSelectElement>("select")!.value,
      "ai_rating_asc",
    );
    assert.equal(
      d.querySelector<HTMLInputElement>("input[name=no]")!.value,
      "42",
    );
    assert.equal(
      d.querySelector<HTMLInputElement>("input[name=no_to]")!.value,
      "100",
    );
    assert.equal(
      d.querySelector("#mobile-nav-toggle")!.getAttribute("aria-label"),
      "메뉴 열기·닫기",
    );
    assert.equal(
      d.querySelector("#tabs-menu-button span")!.textContent,
      "더 보기",
    );
    assert.equal(d.querySelector("pre")!.textContent, "AI推定難易度");
    history.restore();
    assert.equal(d.body.innerHTML, before);
  } finally {
    dom.window.close();
  }
});

test("new AI pages load their dictionaries and preserve account names, timestamps and counts", async () => {
  for (const [path, html, expected] of [
    [
      "/statistics/ai_questions",
      '<main id="content"><h4>🤖 AIの疑問点（新しい順・123件）</h4></main>',
      "🤖 AI의 질문(최신순·123개)",
    ],
    [
      "/users/10/ai_code",
      '<main id="content"><h3><span>yuki2006</span> さんのAI生成コード置き場</h3></main>',
      "yuki2006 님의 AI 생성 코드 보관함",
    ],
    [
      "/problems/graph",
      '<p id="problem-graph-status">123 問(Claude、2026-12-02 12:34 更新)。絞り込みで 45 問を表示</p>',
      "123문제(Claude, 2026-12-02 12:34 갱신). 필터링한 45문제 표시",
    ],
    [
      "/users/10/ai_code/82",
      '<main id="content"><p><a href="/users/10/ai_code">&lt; yuki2006さんのAI生成コード置き場</a></p><button id="ai_code_copy">コードをコピー</button><pre id="ai_code_source">コードをコピー</pre></main>',
      "< yuki2006님의 AI 생성 코드 보관함코드 복사コードをコピー",
    ],
  ]) {
    const dom = new JSDOM(html);
    try {
      const d = dom.window.document;
      const original = d.body.innerHTML;
      const history = new TranslationHistory();
      await translate(d, path, history);
      assert.equal(d.body.textContent, expected);
      history.restore();
      assert.equal(d.body.innerHTML, original);
    } finally {
      dom.window.close();
    }
  }
});

test("native countdown refreshes translate current values and restore the latest source", async () => {
  const dom = new JSDOM(
    '<main id="content"><div class="next-event-card" data-countdown-prefix="終了まで "><div class="nec-countdown"></div></div></main>',
  );
  try {
    const d = dom.window.document;
    const countdown = d.querySelector(".nec-countdown")!;
    const history = new TranslationHistory();
    for (const [source, expected] of [
      ["終了まで あと 3日 2時間 1分", "종료까지 3일 2시간 1분 남음"],
      ["終了まで あと 2時間 1分", "종료까지 2시간 1분 남음"],
      ["終了まで あと 1分", "종료까지 1분 남음"],
    ]) {
      countdown.textContent = source;
      await translate(d, "/", history);
      assert.equal(countdown.textContent, expected);
    }
    assert.equal(
      d
        .querySelector(".next-event-card")!
        .getAttribute("data-countdown-prefix"),
      "終了まで ",
    );
    history.restore();
    assert.equal(countdown.textContent, "終了まで あと 1分");
  } finally {
    dom.window.close();
  }
});

test("AI graph status translates interface text while preserving generated explanations and review content", async () => {
  const dom = new JSDOM(
    '<div id="problem-graph"><div class="graph-tech">AI自力: 解けなかった(元のコメント)。解説を読んで納得</div><div class="graph-review-comment">レビューを書く</div><div class="graph-reason">元の説明</div><div class="graph-rating-split">アルゴ 800 / 考察 1200</div><div id="problem-graph-tech-stats"><span>当てはまる 12 問の AI推定難易度: 中央値 </span><span>、最小 800・最大 1200</span></div></div>',
  );
  try {
    const d = dom.window.document;
    const before = d.body.innerHTML;
    const history = new TranslationHistory();
    await translate(d, "/problems/graph", history);
    assert.equal(
      d.querySelector(".graph-tech")!.textContent,
      "AI 자체 풀이: 풀지 못함(元のコメント). 해설을 읽고 이해함",
    );
    assert.equal(
      d.querySelector(".graph-review-comment")!.textContent,
      "レビューを書く",
    );
    assert.equal(d.querySelector(".graph-reason")!.textContent, "元の説明");
    assert.equal(
      d.querySelector(".graph-rating-split")!.textContent,
      "알고리즘 800 / 발상 1200",
    );
    assert.equal(
      d.querySelector("#problem-graph-tech-stats")!.textContent,
      "조건에 맞는 12문제의 AI 추정 난이도: 중앙값 , 최솟값 800·최댓값 1200",
    );
    history.restore();
    assert.equal(d.body.innerHTML, before);
  } finally {
    dom.window.close();
  }
});

test("new help article routes translate prose and benchmarks without changing runnable examples or inline math", async () => {
  const fixtures = [
    {
      path: "/help/cli",
      title: "CLI ツールからのログインと提出",
      heading: "CLI 도구에서 로그인하고 제출하기",
      prose: "<p><code>interval</code> 秒おきに、次を呼んでください。</p>",
      expected: "interval 초마다 다음을 호출해 주세요.",
    },
    {
      path: "/help/language_features",
      title: "言語別のテク",
      heading: "언어별 기법",
      prose:
        '<p>各列が何を測っているかと、時間の測り方は、<a href="#notes">ページの下</a>に書きました。</p><small>C++23 比 35〜50%</small><small>128 ビット整数の 2.2〜2.4 倍(41〜46% の速さ)</small><p>10<sup>18</sup></p>',
      expected:
        "각 열에서 측정하는 내용과 시간 측정 방법은 페이지 아래쪽에 설명했습니다.",
    },
    {
      path: "/help/contest",
      title: "コンテストの機能",
      heading: "대회 기능",
      prose:
        '<div class="tg-note">1 に合言葉を入れて、2 で保存します。</div><input value="secret-example">',
      expected: "1에 암호를 입력하고 2를 눌러 저장합니다.",
    },
    {
      path: "/help/judge_code",
      title: "ジャッジコードの仕様",
      heading: "채점기 코드 명세",
      prose:
        "<p>プロセス1 は標準入出力(FD0/FD1)、プロセス2 は FD3/FD4 を使います。プロセス1 は <code>sys.stdin</code>でも、明示的に FD番号を指定する <code>os.fdopen(0)</code>でもどちらでも書けます。</p>",
      expected:
        "프로세스 1은 표준 입출력(FD0/FD1), 프로세스 2는 FD3/FD4를 사용합니다. 프로세스 1은 sys.stdin으로 작성해도 되고, FD 번호를 명시적으로 지정하는 os.fdopen(0)으로 작성해도 됩니다.",
    },
  ];
  for (const f of fixtures) {
    const dom = new JSDOM(
      `<title>${f.title} - yukicoder</title><main id="content"><h3>${f.title}</h3>${f.prose}<pre><code>print("言語別のテク")</code></pre></main>`,
    );
    try {
      const d = dom.window.document;
      const original = d.documentElement.outerHTML;
      const protectedHtml = [...d.querySelectorAll("pre,code,sup,input,a")].map(
        (e) => e.outerHTML,
      );
      const history = new TranslationHistory();
      await translate(d, f.path, history);
      assert.equal(d.title, `${f.heading} - yukicoder`);
      assert.equal(d.querySelector("h3")!.textContent, f.heading);
      assert.equal(
        d
          .querySelector("p, .tg-note")!
          .textContent!.replace(/\s+/gu, " ")
          .trim(),
        f.expected,
      );
      assert.deepEqual(
        [...d.querySelectorAll("pre,code,sup,input")].map((e) => e.outerHTML),
        protectedHtml.filter((s) => !s.startsWith("<a ")),
      );
      if (f.path === "/help/language_features") {
        assert.deepEqual(
          [...d.querySelectorAll("small")].map((e) => e.textContent),
          ["C++23 대비 35〜50%", "128비트 정수의 2.2〜2.4배(41〜46% 속도)"],
        );
        assert.equal(d.querySelector("a")!.getAttribute("href"), "#notes");
      }
      history.restore();
      assert.equal(d.documentElement.outerHTML, original);
    } finally {
      dom.window.close();
    }
  }
});
