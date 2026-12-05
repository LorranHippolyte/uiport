// Runs inside the source browser. No Node state is captured by this function.
// Measures whether the selected root renders something of its own or through
// its children. A root without a box of its own can still be visible:
// `display: contents`, a zero-sized wrapper around an absolutely positioned
// child, or a parent whose visibility is overridden by a child.
export function measureRoot(element) {
  const elProto = Element.prototype;
  const docProto = Object.getPrototypeOf(document);
  const protoGetter = (proto, prop) => {
    for (let p = proto; p; p = Object.getPrototypeOf(p)) {
      const desc = Object.getOwnPropertyDescriptor(p, prop);
      if (desc?.get) return desc.get;
    }
    return null;
  };
  const protoMethod = (proto, prop) => {
    for (let p = proto; p; p = Object.getPrototypeOf(p)) {
      const desc = Object.getOwnPropertyDescriptor(p, prop);
      if (typeof desc?.value === "function") return desc.value;
    }
    return null;
  };
  const childrenGetter = protoGetter(elProto, "children");
  const textContentGetter = protoGetter(elProto, "textContent");
  const rectFn = protoMethod(elProto, "getBoundingClientRect");
  const checkVisFn = protoMethod(elProto, "checkVisibility");
  const createRangeFn = protoMethod(docProto, "createRange");
  const styleOf = (node) => getComputedStyle(node);
  const hiddenByStyle = (node) => {
    const style = styleOf(node);
    if (style.display === "none" || style.visibility === "hidden") return true;
    return Boolean(
      checkVisFn &&
      !checkVisFn.call(node, { checkOpacity: true, checkVisibilityCSS: true }),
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
    const box = rectFn.call(node);
    consider(box);
    // Text nodes have no box of their own. A range over the content reports
    // theirs, but only when the element does not clip that text away: a
    // zero-sized box with overflow hidden hides it, while `display: contents`
    // lays the text out in the parent.
    const holdsText = style.display === "contents" || box.height > 0;
    const text = textContentGetter ? textContentGetter.call(node) : "";
    if (holdsText && text && text.trim()) {
      const range = createRangeFn.call(document);
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) consider(rect);
    }
    const children = childrenGetter ? childrenGetter.call(node) : [];
    for (const child of children) walk(child, depth + 1, opacity);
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

/**
 * Runs inside the source browser. Discovers candidate section selectors,
 * declared/loaded fonts, visual libraries, canvases and animations.
 */
export function probePage({ selector }) {
  const elProto = Element.prototype;
  const docProto = Object.getPrototypeOf(document);
  const protoGetter = (proto, prop) => {
    for (let p = proto; p; p = Object.getPrototypeOf(p)) {
      const desc = Object.getOwnPropertyDescriptor(p, prop);
      if (desc?.get) return desc.get;
    }
    return null;
  };
  const protoMethod = (proto, prop) => {
    for (let p = proto; p; p = Object.getPrototypeOf(p)) {
      const desc = Object.getOwnPropertyDescriptor(p, prop);
      if (typeof desc?.value === "function") return desc.value;
    }
    return null;
  };

  const idGetter = protoGetter(elProto, "id");
  const tagGetter = protoGetter(elProto, "tagName");
  const classListGetter = protoGetter(elProto, "classList");
  const childrenGetter = protoGetter(elProto, "children");
  const prevSibGetter = protoGetter(elProto, "previousElementSibling");
  const parentElGetter = protoGetter(elProto, "parentElement");
  const nodeTypeGetter = protoGetter(elProto, "nodeType");
  const childNodesGetter = protoGetter(elProto, "childNodes");
  const nodeValueGetter = protoGetter(elProto, "nodeValue");
  const shadowRootGetter = protoGetter(elProto, "shadowRoot");

  const getAttr = (el, name) => elProto.getAttribute.call(el, name);
  const hasAttr = (el, name) => elProto.hasAttribute.call(el, name);
  const qsa = (el, sel) => elProto.querySelectorAll.call(el, sel);
  const qs = (el, sel) => elProto.querySelector.call(el, sel);
  const rectOf = (el) => elProto.getBoundingClientRect.call(el);
  const idOf = (el) => idGetter.call(el);
  const tagOf = (el) => String(tagGetter.call(el) || "").toUpperCase();
  const classListOf = (el) => classListGetter.call(el);
  const childrenOf = (el) => childrenGetter.call(el);
  const prevSiblingOf = (el) => prevSibGetter.call(el);
  const parentOf = (el) => parentElGetter.call(el);
  const nodeTypeOf = (node) => nodeTypeGetter.call(node);
  const childNodesOf = (node) => childNodesGetter.call(node);
  const nodeValueOf = (node) => nodeValueGetter.call(node);
  const shadowRootOf = (el) =>
    shadowRootGetter ? shadowRootGetter.call(el) : el.shadowRoot;

  const docQsaFn = protoMethod(docProto, "querySelectorAll");
  const docQsFn = protoMethod(docProto, "querySelector");
  const docQsa = (sel) => docQsaFn.call(document, sel);
  const docQs = (sel) => docQsFn.call(document, sel);
  const docBody = protoGetter(docProto, "body")?.call(document) || null;
  const docEl =
    protoGetter(docProto, "documentElement")?.call(document) || null;
  const docScripts = protoGetter(docProto, "scripts")?.call(document) || [];
  const docSheets = protoGetter(docProto, "styleSheets")?.call(document) || [];
  const docAdopted =
    protoGetter(docProto, "adoptedStyleSheets")?.call(document) || [];
  const docFonts = protoGetter(docProto, "fonts")?.call(document) || [];

  const isUnique = (candidate) => {
    if (!candidate) return false;
    try {
      return docQsa(candidate).length === 1;
    } catch {
      return false;
    }
  };

  const escapeAttr = (value) =>
    String(value).replace(
      // eslint-disable-next-line no-control-regex
      /[\u0000-\u001f\u007f-\u009f"\\]/g,
      (ch) => {
        if (ch === "\\" || ch === '"') return `\\${ch}`;
        return `\\${ch.codePointAt(0).toString(16)} `;
      },
    );

  const escapeIdent = (value) =>
    CSS.escape(String(value)).replace(
      /[\u0080-\u009f]/g,
      (ch) => `\\${ch.codePointAt(0).toString(16)} `,
    );

  const sanitizeText = (value) =>
    String(value || "")
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const isGeneratedClass = (name) =>
    /^(?:css-|sc-|jsx-|_|[a-z]+-(?=.*[0-9])[a-f0-9]{5,}$)/i.test(name) ||
    /[:[\]/]/.test(name);

  const uniqueSelector = (element) => {
    const tag = tagOf(element).toLowerCase();
    const elId = idOf(element);
    if (elId) {
      const byId = `#${escapeIdent(elId)}`;
      if (isUnique(byId)) return byId;
    }
    for (const attr of ["data-testid", "data-section"]) {
      const val = getAttr(element, attr);
      if (val) {
        const byAttr = `${tag}[${attr}="${escapeAttr(val)}"]`;
        if (isUnique(byAttr)) return byAttr;
      }
    }
    for (const cls of classListOf(element) || []) {
      if (isGeneratedClass(cls)) continue;
      const byClass = `${tag}.${escapeIdent(cls)}`;
      if (isUnique(byClass)) return byClass;
    }
    const parts = [];
    let cur = element;
    while (cur && nodeTypeOf(cur) === 1) {
      if (cur === docBody) {
        parts.unshift("body");
        break;
      }
      if (cur === docEl) {
        parts.unshift("html");
        break;
      }
      const curId = idOf(cur);
      if (curId && isUnique(`#${escapeIdent(curId)}`)) {
        parts.unshift(`#${escapeIdent(curId)}`);
        break;
      }
      const curTagUpper = tagOf(cur);
      const curTag = curTagUpper.toLowerCase();
      const parent = parentOf(cur);
      const sameTagCount = parent
        ? [...childrenOf(parent)].filter(
            (child) => tagOf(child) === curTagUpper,
          ).length
        : 1;
      if (sameTagCount > 1) {
        let index = 1;
        let sib = prevSiblingOf(cur);
        while (sib) {
          if (tagOf(sib) === curTagUpper) index++;
          sib = prevSiblingOf(sib);
        }
        parts.unshift(`${curTag}:nth-of-type(${index})`);
      } else {
        parts.unshift(curTag);
      }
      cur = parent;
    }
    return parts.join(" > ");
  };

  const isVisible = (element) => {
    const style = getComputedStyle(element);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      Number(style.opacity) <= 0
    )
      return false;
    if (
      elProto.checkVisibility &&
      !elProto.checkVisibility.call(element, {
        checkOpacity: true,
        checkVisibilityCSS: true,
      })
    )
      return false;
    return true;
  };

  const skipTextTags = new Set([
    "HEAD",
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEMPLATE",
    "TEXTAREA",
    "IFRAME",
    "OBJECT",
    "CANVAS",
    "VIDEO",
    "AUDIO",
  ]);
  const isNodeHidden = (node) => {
    if (skipTextTags.has(tagOf(node))) return true;
    if (hasAttr(node, "hidden") || getAttr(node, "aria-hidden") === "true")
      return true;
    const style = getComputedStyle(node);
    return (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.contentVisibility === "hidden" ||
      Number(style.opacity) <= 0
    );
  };
  const isSubtreeVisible = (node, stopAt) => {
    for (let cur = node; cur && nodeTypeOf(cur) === 1; cur = parentOf(cur)) {
      if (isNodeHidden(cur)) return false;
      if (cur === stopAt) break;
    }
    return true;
  };
  const visibleText = (root) => {
    const chunks = [];
    const walk = (node) => {
      const type = nodeTypeOf(node);
      if (type === 3) {
        const text = nodeValueOf(node);
        if (text && text.trim()) chunks.push(text);
        return;
      }
      if (type !== 1 || isNodeHidden(node)) return;
      for (const child of childNodesOf(node)) walk(child);
    };
    walk(root);
    return sanitizeText(chunks.join(" "));
  };

  const candidateNodes = new Set();
  for (const el of docQsa("header, nav, main, section, article, aside, footer"))
    candidateNodes.add(el);
  if (docBody)
    for (const child of childrenOf(docBody)) candidateNodes.add(child);
  const main = docQs("main");
  if (main) for (const child of childrenOf(main)) candidateNodes.add(child);

  const ignoredTags = new Set([
    "HEAD",
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEMPLATE",
    "META",
    "LINK",
    "BASE",
    "IFRAME",
    "OBJECT",
    "EMBED",
  ]);
  const candidates = [...candidateNodes]
    .filter((el) => !ignoredTags.has(tagOf(el)))
    .map((el) => ({ el, rect: rectOf(el) }))
    .filter(
      ({ el, rect }) => rect.width >= 120 && rect.height >= 40 && isVisible(el),
    )
    .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left)
    .slice(0, 15)
    .map(({ el, rect }) => {
      const elTag = tagOf(el);
      const aria = sanitizeText(getAttr(el, "aria-label"));
      const heading = aria
        ? ""
        : [...qsa(el, "h1, h2, h3")]
            .filter((node) => isSubtreeVisible(node, el))
            .map(visibleText)
            .find(Boolean) || "";
      const cleanLabel = aria || heading || visibleText(el);
      const label =
        cleanLabel.length > 80 ? `${cleanLabel.slice(0, 77)}...` : cleanLabel;
      const hasShadowDom =
        Boolean(shadowRootOf(el)) ||
        [...qsa(el, "*")].some((node) => Boolean(shadowRootOf(node)));
      return {
        selector: uniqueSelector(el),
        tag: elTag.toLowerCase(),
        id: sanitizeText(idOf(el)) || null,
        label,
        box: {
          x: Math.round(rect.left),
          y: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
        elements: qsa(el, "*").length + 1,
        features: {
          canvas: elTag === "CANVAS" || Boolean(qs(el, "canvas")),
          iframe:
            ["IFRAME", "OBJECT", "EMBED"].includes(elTag) ||
            Boolean(qs(el, "iframe, object, embed")),
          video: elTag === "VIDEO" || Boolean(qs(el, "video")),
          shadowDom: hasShadowDom,
        },
      };
    });

  const scope = selector ? docQs(selector) : docBody;

  const fontMap = new Map();
  for (const face of docFonts) {
    const family = sanitizeText(
      String(face.family || "").replace(/^['"]|['"]$/g, ""),
    );
    if (!family) continue;
    let entry = fontMap.get(family);
    if (!entry) {
      entry = { family, weights: new Set(), styles: new Set(), loaded: false };
      fontMap.set(family, entry);
    }
    if (face.weight) entry.weights.add(String(face.weight));
    if (face.style) entry.styles.add(String(face.style));
    if (face.status === "loaded") entry.loaded = true;
  }
  const fonts = [...fontMap.values()]
    .map((entry) => ({
      family: entry.family,
      weights: [...entry.weights].sort(),
      styles: [...entry.styles].sort(),
      loaded: entry.loaded,
    }))
    .sort((a, b) => (a.family < b.family ? -1 : a.family > b.family ? 1 : 0));

  const libraries = new Set();
  const scriptChecks = [
    ["gsap", /gsap/i],
    ["ScrollTrigger", /scrolltrigger/i],
    ["framer-motion", /framer-motion|motion(?:\.min)?\.js/i],
    ["three", /three(?:\.min|\.module)?\.js/i],
    ["pixi", /pixi/i],
    ["lottie", /lottie/i],
    ["lenis", /lenis/i],
    ["aos", /(?:^|[/._-])aos(?:\.|\/|-)/i],
    ["swiper", /swiper/i],
    ["splide", /splide/i],
    ["anime", /anime(?:\.min)?\.js/i],
    ["webflow", /webflow/i],
  ];
  for (const script of docScripts) {
    if (!script.src) continue;
    for (const [name, pattern] of scriptChecks)
      if (pattern.test(script.src)) libraries.add(name);
  }
  const globalChecks = [
    ["gsap", () => typeof window.gsap !== "undefined"],
    ["ScrollTrigger", () => typeof window.ScrollTrigger !== "undefined"],
    ["three", () => typeof window.THREE !== "undefined"],
    ["pixi", () => typeof window.PIXI !== "undefined"],
    [
      "lottie",
      () =>
        typeof window.lottie !== "undefined" ||
        typeof window.bodymovin !== "undefined",
    ],
    ["lenis", () => typeof window.Lenis !== "undefined"],
    ["aos", () => typeof window.AOS !== "undefined"],
    ["swiper", () => typeof window.Swiper !== "undefined"],
    ["splide", () => typeof window.Splide !== "undefined"],
    ["anime", () => typeof window.anime !== "undefined"],
    ["webflow", () => typeof window.Webflow !== "undefined"],
  ];
  for (const [name, check] of globalChecks) {
    try {
      if (check()) libraries.add(name);
    } catch {}
  }
  if (docQs("[data-framer-appear-id]")) libraries.add("framer-motion");
  if (
    docEl &&
    (hasAttr(docEl, "data-wf-page") || hasAttr(docEl, "data-wf-site"))
  )
    libraries.add("webflow");
  if (docQs("[data-aos]")) libraries.add("aos");
  if (docQs("lottie-player, dotlottie-player")) libraries.add("lottie");

  const canvasSet = new Set();
  if (scope && tagOf(scope) === "CANVAS") canvasSet.add(scope);
  for (const canvas of scope ? qsa(scope, "canvas") : docQsa("canvas"))
    canvasSet.add(canvas);
  const canvases = [...canvasSet].map((canvas) => {
    const rect = rectOf(canvas);
    return {
      selector: uniqueSelector(canvas),
      width: canvas.width,
      height: canvas.height,
      cssWidth: Math.round(rect.width),
      cssHeight: Math.round(rect.height),
    };
  });

  const docGetAnimationsFn = protoMethod(docProto, "getAnimations");
  const rawAnimations =
    scope && elProto.getAnimations
      ? elProto.getAnimations.call(scope, { subtree: true })
      : docGetAnimationsFn
        ? docGetAnimationsFn.call(document)
        : [];
  let cssAnimation = 0;
  let cssTransition = 0;
  let waapi = 0;
  let scrollDriven = 0;
  for (const animation of rawAnimations) {
    const kind = animation.constructor?.name || "Animation";
    if (kind === "CSSAnimation") cssAnimation++;
    else if (kind === "CSSTransition") cssTransition++;
    else waapi++;
    if (
      animation.timeline &&
      animation.timeline.constructor?.name !== "DocumentTimeline"
    )
      scrollDriven++;
  }
  let keyframes = 0;
  let unreadableStylesheets = 0;
  const countKeyframes = (rules) => {
    for (const rule of rules) {
      if (rule.type === 7) keyframes++;
      else if (rule.cssRules) countKeyframes(rule.cssRules);
    }
  };
  for (const sheet of [...docSheets, ...docAdopted]) {
    try {
      countKeyframes(sheet.cssRules);
    } catch {
      unreadableStylesheets++;
    }
  }

  return {
    candidates,
    fonts,
    libraries: [...libraries].sort(),
    canvases,
    animations: {
      total: rawAnimations.length,
      cssAnimation,
      cssTransition,
      waapi,
      scrollDriven,
      keyframes,
      unreadableStylesheets,
    },
  };
}
