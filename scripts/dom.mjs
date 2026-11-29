// Runs inside the source browser. No Node state is captured by this function.
// Measures whether the selected root renders something of its own or through
// its children. A root without a box of its own can still be visible:
// `display: contents`, a zero-sized wrapper around an absolutely positioned
// child, or a parent whose visibility is overridden by a child.
export function measureRoot(element) {
  const styleOf = (node) => getComputedStyle(node);
  const hiddenByStyle = (node) => {
    const style = styleOf(node);
    if (style.display === "none" || style.visibility === "hidden") return true;
    return Boolean(
      node.checkVisibility &&
      !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
    );
  };
  // The largest box that renders, considering the element itself, its
  // descendants at any depth and the text it holds. A root without a box of
  // its own is still visible when something inside it renders.
  let width = 0;
  let height = 0;
  const consider = (box) => {
    if (box.width > 0 && box.height > 0) {
      width = Math.max(width, box.width);
      height = Math.max(height, box.height);
    }
  };
  const walk = (node, depth, inheritedOpacity) => {
    if (depth > 16) return;
    const style = styleOf(node);
    if (style.display === "none" || style.visibility === "hidden") return;
    if (style.contentVisibility === "hidden") return;
    // The opacity of the ancestors multiplies, so a transparent ancestor
    // hides everything below it.
    const opacity = inheritedOpacity * (Number(style.opacity) || 0);
    if (opacity <= 0) return;
    const box = node.getBoundingClientRect();
    consider(box);
    // Text nodes have no box of their own. A range over the content reports
    // theirs, but only when the element does not clip that text away: a
    // zero-sized box with overflow hidden hides it, while `display: contents`
    // lays the text out in the parent.
    const holdsText = style.display === "contents" || box.height > 0;
    if (holdsText && node.textContent && node.textContent.trim()) {
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) consider(rect);
    }
    for (const child of node.children) walk(child, depth + 1, opacity);
  };
  walk(element, 0, 1);
  const displaysNothing = width <= 0 || height <= 0;
  // A root hidden by its own style displays nothing even when a child could
  // override the visibility. A root without a box is empty instead.
  // `display: contents` has no box of its own, and the browser reports it as
  // not visible even when its children render.
  const hidden =
    displaysNothing &&
    styleOf(element).display !== "contents" &&
    hiddenByStyle(element);
  return { hidden, visible: !displaysNothing, width, height };
}

export function extractSection({
  selector: targetSelector,
  omitScripts = false,
  idAttribute = "data-uiport-id",
  rootAttribute = "data-uiport-root",
  rootValue = "true",
}) {
  const target = document.querySelector(targetSelector);
  if (!target) throw new Error("Target disappeared before capture.");
  if (
    [
      "HEAD",
      "SCRIPT",
      "STYLE",
      "LINK",
      "META",
      "BASE",
      "IFRAME",
      "OBJECT",
      "EMBED",
    ].includes(target.tagName)
  )
    throw new Error("Select a section container such as main, section or div.");
  let removedExecutable = 0;
  let canvasFailures = 0;
  // Ignore control characters when checking executable URL schemes.
  const unsafe = (value) =>
    /^(javascript:|vbscript:|data:)/i.test(
      // eslint-disable-next-line no-control-regex
      value.replace(/[\u0000-\u0020]/g, ""),
    );
  const clean = (element) => {
    for (const attr of [...element.attributes]) {
      if (
        (omitScripts && /^on/i.test(attr.name)) ||
        ["srcdoc", "autofocus", "ping"].includes(attr.name) ||
        (["href", "xlink:href", "action", "formaction"].includes(attr.name) &&
          omitScripts &&
          unsafe(attr.value))
      ) {
        element.removeAttribute(attr.name);
        removedExecutable++;
      }
    }
    if (element.tagName === "FORM") element.setAttribute("action", "#");
    if (element.hasAttribute("formaction"))
      element.setAttribute("formaction", "#");
    if (["IFRAME", "OBJECT", "EMBED"].includes(element.tagName)) {
      element.removeAttribute("src");
      element.removeAttribute("data");
      element.setAttribute("sandbox", "");
    }
    return element;
  };

  const deepElements = [];
  const visit = (element) => {
    if (!(element instanceof Element)) return;
    deepElements.push(element);
    if (element.shadowRoot)
      for (const child of element.shadowRoot.children) visit(child);
    for (const child of element.children) visit(child);
  };
  visit(target);
  deepElements.forEach((element, index) =>
    element.setAttribute(idAttribute, `up-${index}`),
  );
  target.setAttribute(rootAttribute, rootValue);
  let parent = target.parentElement;
  let ancestorId = 0;
  while (parent) {
    parent.setAttribute(idAttribute, `up-ancestor-${ancestorId++}`);
    parent = parent.parentElement;
  }
  let preservedScripts = 0;

  const absoluteUrl = (value, base = document.baseURI) => {
    if (
      !value ||
      /^(data:|blob:|#|javascript:|mailto:|tel:)/i.test(value.trim())
    )
      return value;
    try {
      return new URL(value, base).href;
    } catch {
      return value;
    }
  };
  const absolutizeCssUrls = (cssText, base) =>
    String(cssText || "").replace(
      /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,
      (full, quote, raw) => {
        const value = raw.trim();
        if (/^(data:|blob:|#)/i.test(value)) return full;
        return `url("${absoluteUrl(value, base)}")`;
      },
    );

  const cloneDeep = (source) => {
    if (!(source instanceof Element)) return source.cloneNode(true);
    if (
      ["BASE", "META", "LINK"].includes(source.tagName.toUpperCase()) ||
      (omitScripts && source.tagName.toUpperCase() === "SCRIPT")
    ) {
      removedExecutable++;
      return document.createTextNode("");
    }
    if (source.tagName.toUpperCase() === "SCRIPT") preservedScripts++;
    const clone = clean(source.cloneNode(false));
    for (const name of [
      "src",
      "href",
      "xlink:href",
      "poster",
      "data-src",
      "data-background-image",
    ]) {
      if (clone.hasAttribute(name))
        clone.setAttribute(
          name,
          absoluteUrl(clone.getAttribute(name), source.baseURI),
        );
    }
    if (source.hasAttribute("style"))
      clone.setAttribute(
        "style",
        absolutizeCssUrls(source.getAttribute("style"), source.baseURI),
      );
    if (source instanceof HTMLImageElement && source.currentSrc)
      clone.setAttribute("src", source.currentSrc);
    if (source instanceof HTMLInputElement) {
      clone.setAttribute(
        "value",
        ["password", "hidden"].includes(source.type) ? "" : source.value,
      );
      if (source.checked) clone.setAttribute("checked", "");
      else clone.removeAttribute("checked");
    }
    if (source instanceof HTMLTextAreaElement) {
      clone.textContent = source.value;
      return clone;
    }
    if (source instanceof HTMLOptionElement) {
      if (source.selected) clone.setAttribute("selected", "");
      else clone.removeAttribute("selected");
    }
    if (source instanceof HTMLCanvasElement) {
      try {
        const image = document.createElement("img");
        for (const attribute of clone.attributes)
          image.setAttribute(attribute.name, attribute.value);
        image.setAttribute("src", source.toDataURL("image/png"));
        image.setAttribute("data-extracted-canvas-frame", "true");
        image.width = source.width;
        image.height = source.height;
        return image;
      } catch {
        canvasFailures++;
      }
    }
    if (source.tagName === "STYLE") {
      // A style element created by a script can hold text that an HTML parser
      // would read as the end of the element. The escape keeps the text in one
      // piece and is equivalent CSS.
      clone.textContent = absolutizeCssUrls(
        source.textContent,
        source.baseURI,
      ).replace(/<\/style/gi, "<\\/style");
      return clone;
    }
    if (source.shadowRoot) {
      const template = document.createElement("template");
      template.setAttribute("shadowrootmode", "open");
      for (const sheet of source.shadowRoot.adoptedStyleSheets || []) {
        try {
          const style = document.createElement("style");
          style.textContent = [...sheet.cssRules]
            .map((rule) => rule.cssText)
            .join("\n");
          template.content.append(style);
        } catch {}
      }
      for (const child of source.shadowRoot.childNodes)
        template.content.append(cloneDeep(child));
      clone.append(template);
    }
    if (source.tagName === "TEMPLATE") {
      for (const child of source.content.childNodes)
        clone.content.append(cloneDeep(child));
    } else
      for (const child of source.childNodes) clone.append(cloneDeep(child));
    return clone;
  };

  const attributesOf = (element) =>
    [...clean(element.cloneNode(false)).attributes].map((attribute) => ({
      name: attribute.name,
      value: attribute.value,
    }));

  const ancestors = [];
  let ancestor = target.parentElement;
  while (
    ancestor &&
    ancestor !== document.body &&
    ancestor !== document.documentElement
  ) {
    ancestors.unshift({
      tag: ancestor.tagName.toLowerCase(),
      attributes: attributesOf(ancestor),
    });
    ancestor = ancestor.parentElement;
  }

  const stylesheets = [
    ...document.styleSheets,
    ...document.adoptedStyleSheets,
  ].map((sheet, order) => {
    const owner = sheet.ownerNode;
    let text = null;
    try {
      text = [...sheet.cssRules].map((rule) => rule.cssText).join("\n");
    } catch {
      if (!sheet.href && owner?.tagName === "STYLE") text = owner.textContent;
    }
    return {
      order,
      href: sheet.href || null,
      baseUrl: sheet.href || owner?.baseURI || document.baseURI,
      media: sheet.media?.mediaText || "",
      disabled: sheet.disabled,
      text,
    };
  });

  const animations = [];
  const seen = new Set();
  for (const element of deepElements) {
    for (const animation of element.getAnimations({ subtree: false })) {
      if (seen.has(animation)) continue;
      seen.add(animation);
      const effect = animation.effect;
      let keyframes = null;
      let timing = null;
      try {
        keyframes = effect?.getKeyframes?.() || null;
      } catch {}
      try {
        timing = effect?.getTiming?.() || null;
        if (timing?.iterations === Infinity) timing.iterations = "Infinity";
      } catch {}
      animations.push({
        kind: animation.constructor?.name || "Animation",
        targetId: effect?.target?.getAttribute?.(idAttribute) || null,
        pseudoElement: effect?.pseudoElement || null,
        keyframes,
        timing,
        timeline: animation.timeline?.constructor?.name || null,
        currentTime:
          typeof animation.currentTime === "number"
            ? animation.currentTime
            : null,
        playbackRate: animation.playbackRate,
        playState: animation.playState,
      });
    }
  }

  const rootTag = target.tagName.toLowerCase();
  const wholeDocument = rootTag === "html";
  const fullPage = wholeDocument || rootTag === "body";
  const content = cloneDeep(fullPage ? document.body : target);
  const html = fullPage ? content.innerHTML : content.outerHTML;
  // A full-document selection also preserves original head scripts/data. CSS,
  // base URLs and the viewport are handled by the export's document builder.
  const headHtml = wholeDocument
    ? [...document.head.children]
        .filter((node) => ["SCRIPT", "NOSCRIPT"].includes(node.tagName))
        .map((node) => cloneDeep(node).outerHTML || "")
        .join("\n")
    : "";
  const visualLibraryPattern =
    /(gsap|scrolltrigger|lottie|aos(?:\.|-|\/)|swiper|splide|lenis|anime(?:\.min)?\.js|motion(?:\.min)?\.js|three(?:\.min)?\.js|pixi|webflow)/i;
  const runtimeScripts =
    omitScripts || wholeDocument
      ? []
      : [...document.scripts]
          .filter(
            (script) =>
              script.src &&
              !target.contains(script) &&
              visualLibraryPattern.test(script.src),
          )
          .map((script) => ({
            src: script.src,
            type: script.type || "",
            async: script.async,
            defer: script.defer,
            noModule: script.noModule,
          }));
  return {
    html,
    rootTag,
    headHtml,
    title: document.title,
    preservedScripts,
    runtimeScripts,
    structure: deepElements
      .map((el) => `${el.tagName}:${el.id}:${el.children.length}`)
      .join("|"),
    baseUrl: document.baseURI,
    sourceScripts: document.scripts.length,
    removedExecutable,
    canvasFailures,
    ancestors,
    htmlAttributes: attributesOf(document.documentElement).filter(
      (attribute) => attribute.name !== "lang",
    ),
    bodyAttributes: attributesOf(document.body),
    stylesheets,
    animations,
    featureCounts: {
      elements: deepElements.length,
      canvas: deepElements.filter((el) => el.tagName === "CANVAS").length,
      iframe: deepElements.filter((el) =>
        ["IFRAME", "OBJECT", "EMBED"].includes(el.tagName),
      ).length,
      video: target.querySelectorAll("video").length,
    },
  };
}
