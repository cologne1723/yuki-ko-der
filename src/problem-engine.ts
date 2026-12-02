import type { ProblemCatalog } from "translation-core/problem-catalog";
import {
  sourceStatementBlocks,
  sourceStatementNodes,
} from "translation-core/problem-document";
import { detectProblemRenderProfile } from "translation-core/problem-render-profile";
import { renderProblemMath } from "translation-core/problem-math";
import { sampleDataValues } from "translation-core/problem-samples";
import {
  createProblemLoader,
  ProblemVerificationError,
} from "./problem-loader.ts";
import { createProblemReplacement } from "./problem-replacement.ts";
import { createProblemSemantics } from "./problem-semantics.ts";
export type SourceVerification = {
  status: "verified" | "changed" | "unavailable" | "cancelled";
  detail?: string;
};
export type ProblemOutcome =
  | {
      status: "applied";
      verification?: Promise<SourceVerification>;
      isApplied?: () => boolean;
    }
  | { status: "unavailable" | "cancelled" }
  | { status: "failed"; reason: "network" | "verification"; detail: string };
export function createProblemEngine(host: Window & typeof globalThis) {
  const { document, Node, location } = host;
  const PROBLEM_PATH_PATTERN =
    /^\/problems\/(?:(?:no\/(?<problemNo>\d+))|(?<problemId>\d+))\/?$/u;
  const { semanticStatement, canonicalFormula } = createProblemSemantics(Node);
  const {
    parseHtml,
    parseTranslationDocument,
    sha256Hex,
    cacheRequest,
    loadTranslationDocument,
    verifyCanonicalSource,
  } = createProblemLoader(host);
  const prepareReplacement = createProblemReplacement(
    document,
    semanticStatement,
  );

  type Translation = Awaited<ReturnType<typeof loadTranslationDocument>>;
  type CanonicalResult = SourceVerification & { sourceHtml?: string };
  type Session = {
    key: string;
    isCurrent: () => boolean;
    translation: Promise<Translation>;
    verification?: Promise<CanonicalResult>;
    verificationUnavailable?: boolean;
  };
  type Replacement = Awaited<ReturnType<typeof prepareReplacement>>;
  let session: Session | undefined;
  let applicationRevision = 0;
  let activeReplacement: Replacement | undefined;
  function restoreProblem(options: { renderMath?: boolean } = {}) {
    applicationRevision++;
    const previous = activeReplacement;
    activeReplacement = undefined;
    previous?.restore();
    if (options.renderMath) {
      // The site's one-time typesetting can finish while the originals are
      // detached. Repair restored TeX using the same bundled renderer, keeping
      // the original elements, controls, and already-rendered formulas intact.
      const revision = applicationRevision;
      const content = document.querySelector<HTMLElement>(
        "#content[data-problem-id]",
      );
      const profile = detectProblemRenderProfile(document);
      if (!content || !profile) return;
      const title = content.querySelector<HTMLElement>(":scope > h3");
      const roots = [
        ...(title ? [title] : []),
        ...sourceStatementNodes(content).flatMap((node) => {
          if (node.nodeType === 1) return [node as HTMLElement];
          if (node.nodeType !== 3 || !/\$|\\[([]/u.test(node.textContent ?? ""))
            return [];
          // Bare statement text also needs a render root. Keep this transparent
          // wrapper so a quick language toggle can retain the same nodes even
          // while MathJax is still preparing their output.
          const scope = document.createElement("div");
          scope.style.display = "contents";
          node.replaceWith(scope);
          scope.append(node);
          return [scope];
        }),
      ];
      void (async () => {
        // Let the content controller restore translated title/UI text before
        // typesetting replaces their tracked text nodes.
        await Promise.resolve();
        for (const root of roots) {
          if (revision !== applicationRevision) return;
          if (!root.isConnected) continue;
          await renderProblemMath(root as HTMLElement, profile, {
            fontUrl: (host.browser ?? host.chrome)?.runtime?.getURL?.(
              "mathjax/fonts/woff-v2",
            ),
          });
        }
      })().catch((error) => {
        console.warn("[yukicoder-ko] Original math rendering failed", error);
      });
    }
  }

  function verifySource(
    resource: Session,
    translation: NonNullable<Translation>,
    retry = false,
  ) {
    // View changes reuse failures too; only an explicit retry starts a new request.
    if (resource.verification && !(retry && resource.verificationUnavailable))
      return resource.verification;
    resource.verificationUnavailable = false;
    const request = (async (): Promise<CanonicalResult> => {
      try {
        // Only validated API identity and raw bytes establish source changes.
        const sourceHtml = await verifyCanonicalSource(translation);
        return { status: "verified", sourceHtml };
      } catch (error) {
        return {
          status:
            error instanceof ProblemVerificationError
              ? "changed"
              : "unavailable",
          detail: String(error),
          sourceHtml:
            error instanceof ProblemVerificationError
              ? error.sourceHtml
              : undefined,
        };
      }
    })();
    resource.verification = request;
    void request.then((result) => {
      if (resource.verification === request)
        resource.verificationUnavailable = result.status === "unavailable";
    });
    return request;
  }

  function appliedOutcome(
    resource: Session,
    translation: NonNullable<Translation>,
    apply: Replacement,
    shouldApply: () => boolean,
    retryVerification = false,
  ): ProblemOutcome {
    const isApplied = () =>
      session === resource &&
      resource.isCurrent() &&
      activeReplacement === apply &&
      apply.isActive();
    return {
      status: "applied",
      isApplied,
      verification: verifySource(resource, translation, retryVerification).then(
        (result): SourceVerification => {
          if (!shouldApply() || !isApplied()) return { status: "cancelled" };
          return { status: result.status, detail: result.detail };
        },
      ),
    };
  }

  async function translateProblem(
    shouldApply = () => true,
    catalog?: ProblemCatalog,
    options: { refresh?: boolean; retryVerification?: boolean } = {},
  ): Promise<ProblemOutcome> {
    // Source-only retries never change the current view or cancel preparation.
    if (options.retryVerification) {
      const resource = session;
      const apply = activeReplacement;
      if (
        !resource ||
        !apply ||
        !apply.isActive() ||
        !resource.isCurrent() ||
        !shouldApply()
      )
        return { status: "cancelled" };
      const translation = await resource.translation;
      if (
        !translation ||
        session !== resource ||
        activeReplacement !== apply ||
        !apply.isActive() ||
        !resource.isCurrent() ||
        !shouldApply()
      )
        return { status: "cancelled" };
      return appliedOutcome(resource, translation, apply, shouldApply, true);
    }
    let current = ++applicationRevision;
    const live = () => current === applicationRevision && shouldApply();
    try {
      const pathMatch = location.pathname.match(PROBLEM_PATH_PATTERN);
      const baseUrl =
        host.YUKICODER_KO_CONFIG?.problemTranslationBaseUrl?.trim();
      if (!pathMatch || !baseUrl) {
        return { status: "unavailable" };
      }

      const content = document.querySelector<HTMLElement>(
        "#content[data-problem-id]",
      );
      const pageProblemId = content?.dataset.problemId;
      const routeProblemId = pathMatch.groups?.problemId;
      if (routeProblemId && Number(routeProblemId) !== Number(pageProblemId)) {
        throw new ProblemVerificationError(
          "Problem URL identity differs from the page",
        );
      }
      const expected = catalog?.entries.find((entry) =>
        routeProblemId
          ? entry.problemId === Number(routeProblemId)
          : entry.problemNo === Number(pathMatch.groups?.problemNo),
      );
      const problemNo = Number(
        pathMatch.groups?.problemNo ??
          expected?.problemNo ??
          content
            ?.querySelector(":scope > h3")
            ?.textContent?.match(/^\s*No\.(\d+)\s/u)?.[1],
      );
      if (!Number.isSafeInteger(problemNo) || problemNo < 1)
        return { status: "unavailable" };
      if (catalog && !expected) {
        session = undefined;
        restoreProblem();
        current = applicationRevision;
        try {
          await cacheRequest(
            "remove",
            `problem-translation-html:ko:${problemNo}`,
          );
        } catch (error) {
          console.warn(
            "[yukicoder-ko] Could not clear removed translation",
            error,
          );
        }
        return { status: "unavailable" };
      }
      const key = JSON.stringify([baseUrl, problemNo, pageProblemId, expected]);
      if (options.refresh || session?.key !== key) {
        session = undefined;
        restoreProblem();
        current = applicationRevision;
      }
      if (!live()) return { status: "cancelled" };
      if (activeReplacement && !activeReplacement.isActive()) {
        restoreProblem();
        current = applicationRevision;
      }
      if (!pageProblemId) {
        throw new ProblemVerificationError(
          "Problem page structure is unavailable",
        );
      }

      if (!session) {
        const created: Session = {
          key,
          isCurrent: () =>
            location.pathname === pathMatch[0] &&
            document.querySelector<HTMLElement>("#content[data-problem-id]")
              ?.dataset.problemId === pageProblemId &&
            host.YUKICODER_KO_CONFIG?.problemTranslationBaseUrl?.trim() ===
              baseUrl,
          translation: loadTranslationDocument(
            baseUrl,
            problemNo,
            pageProblemId,
            expected,
          ),
        };
        session = created;
        void created.translation.catch(() => {
          if (session === created) session = undefined;
        });
      }
      const resource = session;
      const translation = await resource.translation;
      if (!live() || session !== resource || !resource.isCurrent())
        return { status: "cancelled" };
      if (!translation) return { status: "unavailable" };
      if (activeReplacement?.isActive())
        return appliedOutcome(
          resource,
          translation,
          activeReplacement,
          shouldApply,
        );
      const profile = detectProblemRenderProfile(document);
      if (!profile) throw new Error("Problem render settings are unavailable");
      let sourceSamplesSha256 =
        expected?.translationSamplesSha256 ?? expected?.sourceSamplesSha256;
      // The source digest covers required IO, while translations can promote
      // explicitly permitted alternative outputs. Validate those against the
      // canonical source instead of treating every digest mismatch as corruption.
      const sampleDigestMismatch =
        sourceSamplesSha256 &&
        (await sha256Hex(
          new TextEncoder().encode(
            JSON.stringify(sampleDataValues(translation.blocks)),
          ),
        )) !== sourceSamplesSha256;
      const hasSamples = (blocks: Element[]) =>
        blocks.some(
          (block) => block.matches(".sample") || block.querySelector(".sample"),
        );
      let canonicalBlocks: Element[] | undefined;
      const pageBlocks = sourceStatementBlocks(
        document.querySelector("#content[data-problem-id]")!,
      );
      if (
        sampleDigestMismatch ||
        (!sourceSamplesSha256 &&
          (hasSamples(translation.blocks) || hasSamples(pageBlocks)))
      ) {
        const result = await verifySource(resource, translation);
        if (!live() || session !== resource || !resource.isCurrent())
          return { status: "cancelled" };
        if (!result.sourceHtml)
          throw new Error(
            result.detail ?? "Canonical sample source is unavailable",
          );
        canonicalBlocks = sourceStatementBlocks(
          parseHtml(result.sourceHtml).body,
        );
        sourceSamplesSha256 = undefined;
      }
      // The site can rebuild the statement while the download is in flight.
      // Re-read the live nodes and identity instead of modifying detached ones.
      const currentContent = document.querySelector<HTMLElement>(
        "#content[data-problem-id]",
      );
      if (
        location.pathname !== pathMatch[0] ||
        currentContent?.dataset.problemId !== pageProblemId ||
        host.YUKICODER_KO_CONFIG?.problemTranslationBaseUrl?.trim() !== baseUrl
      )
        return { status: "cancelled" };
      const liveTitle = currentContent.querySelector(":scope > h3");
      const liveNodes = sourceStatementNodes(currentContent);
      const liveBlocks = liveNodes.filter(
        (node): node is Element => node.nodeType === 1,
      );
      if (!liveTitle || liveNodes.length === 0)
        throw new ProblemVerificationError(
          "Problem page structure is unavailable",
        );
      let apply: Replacement;
      try {
        apply = await prepareReplacement(
          translation,
          liveTitle,
          liveNodes,
          canonicalBlocks ?? liveBlocks,
          {
            profile,
            sourceUrl: new URL(`/problems/no/${problemNo}`, location.origin)
              .href,
            fontUrl: (host.browser ?? host.chrome)?.runtime?.getURL?.(
              "mathjax/fonts/woff-v2",
            ),
            sourceSamplesSha256,
            sourceSampleIndices:
              expected?.translationSamplesSha256 &&
              sourceSamplesSha256 === expected.translationSamplesSha256
                ? expected.sourceSampleIndices
                : undefined,
          },
        );
      } catch (error) {
        throw new ProblemVerificationError(String(error));
      }
      if (
        !live() ||
        session !== resource ||
        !resource.isCurrent() ||
        activeReplacement
      )
        return { status: "cancelled" };
      try {
        apply();
      } catch (error) {
        throw new ProblemVerificationError(String(error));
      }
      activeReplacement = apply;
      return appliedOutcome(resource, translation, apply, shouldApply);
    } catch (error) {
      if (!live()) return { status: "cancelled" };
      return {
        status: "failed",
        reason:
          error instanceof ProblemVerificationError
            ? "verification"
            : "network",
        detail: String(error),
      };
    }
  }

  return {
    canonicalFormula,
    loadTranslationDocument,
    parseHtml,
    parseTranslationDocument,
    prepareReplacement,
    semanticStatement,
    sha256Hex,
    translateProblem,
    restoreProblem,
  };
}
