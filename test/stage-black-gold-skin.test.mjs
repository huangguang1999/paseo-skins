import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";

import {
  buildStageBlackGoldInjectionSource,
  buildStageBlackGoldResetSource,
  buildStageBlackGoldVerificationSource,
  STAGE_BLACK_GOLD_OVERLAY_ID,
  STAGE_BLACK_GOLD_STYLE_ID,
} from "../src/stage-black-gold-skin.mjs";

class FakeStyleDeclaration {
  constructor() {
    this.properties = new Map();
  }

  getPropertyPriority(property) {
    return this.properties.get(property)?.priority ?? "";
  }

  getPropertyValue(property) {
    return this.properties.get(property)?.value ?? "";
  }

  removeProperty(property) {
    this.properties.delete(property);
  }

  setProperty(property, value, priority = "") {
    this.properties.set(property, { priority, value });
  }
}

class FakeElement {
  constructor(tagName = "div") {
    this.attributes = new Map();
    this.children = [];
    this.parentElement = null;
    this.computedStyle = {
      backgroundColor: "rgba(0, 0, 0, 0)",
      color: "rgba(0, 0, 0, 0)",
      cursor: "auto",
    };
    this.rectangle = { bottom: 0, height: 0, left: 0, right: 0, top: 0, width: 0, x: 0, y: 0 };
    this.style = new FakeStyleDeclaration();
    this.tagName = tagName.toUpperCase();
    this.textContent = "";
  }

  append(child) {
    child.parentElement = this;
    this.children.push(child);
  }

  replaceChildren(...children) {
    for (const child of this.children) child.parentElement = null;
    this.children = [];
    for (const child of children) this.append(child);
  }

  closest(selector) {
    let element = this;
    while (element) {
      if (
        (selector.startsWith("#") && element.id === selector.slice(1)) ||
        (!selector.startsWith("#") && element.matches(selector))
      ) {
        return element;
      }
      element = element.parentElement;
    }
    return null;
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  getAttributeNames() {
    return [...this.attributes.keys()];
  }

  getBoundingClientRect() {
    return this.rectangle;
  }

  matches(selector) {
    const testIdentifier = this.getAttribute("data-testid") ?? "";
    return selector
      .split(",")
      .some((candidate) => {
        const normalizedCandidate = candidate.trim();
        const prefix = normalizedCandidate.match(/\[data-testid\^="([^"]+)"\]/)?.[1];
        if (prefix) return testIdentifier.startsWith(prefix);
        if (normalizedCandidate === this.tagName.toLowerCase()) return true;
        if (normalizedCandidate === "[aria-selected]") return this.getAttribute("aria-selected") !== null;
        const attribute = normalizedCandidate.match(/^\[([a-z-]+)="([^"]+)"\]$/);
        return attribute ? this.getAttribute(attribute[1]) === attribute[2] : false;
      });
  }

  querySelectorAll() {
    return this.children.flatMap((child) => [child, ...child.querySelectorAll("*")]);
  }

  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
    this.parentElement = null;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  get id() {
    return this.getAttribute("id") ?? "";
  }

  set id(value) {
    this.setAttribute("id", value);
  }
}

class FakeSvgElement extends FakeElement {}

class FakeHTMLElement {
  static [Symbol.hasInstance](element) {
    return element instanceof FakeElement && !(element instanceof FakeSvgElement);
  }
}

function createRendererHarness({ flushAnimationFrames = false } = {}) {
  const animationFrames = [];
  let mutationCallback = null;
  let routeIntervalCallback = null;
  let routeIntervalCleared = false;
  const documentElement = new FakeElement("html");
  const head = new FakeElement("head");
  const findById = (element, identifier) => {
    if (element.id === identifier) return element;
    for (const child of element.children) {
      const match = findById(child, identifier);
      if (match) return match;
    }
    return null;
  };
  const document = {
    body: null,
    createElement: (tagName) => new FakeElement(tagName),
    createElementNS: (_namespace, tagName) => new FakeSvgElement(tagName),
    documentElement,
    getElementById: (identifier) =>
      findById(head, identifier) ?? findById(documentElement, identifier),
    head,
    readyState: "complete",
  };
  const window = {
    innerHeight: 900,
    innerWidth: 1440,
    location: { pathname: "/new" },
  };
  return {
    context: {
      cancelAnimationFrame() {},
      clearInterval() { routeIntervalCleared = true; },
      document,
      getComputedStyle: (element) => ({
        backgroundColor: element.style.getPropertyValue("background-color") || element.computedStyle.backgroundColor,
        color: element.style.getPropertyValue("color") || element.computedStyle.color,
        cursor: element.computedStyle.cursor,
        position: element.computedStyle.position ?? "static",
        zIndex: element.computedStyle.zIndex ?? "auto",
        boxShadow: element.computedStyle.boxShadow ?? "none",
        getPropertyValue: (property) =>
          element.style.getPropertyValue(property) || element.computedStyle[property] || "rgba(0, 0, 0, 0)",
      }),
      HTMLElement: FakeHTMLElement,
      SVGElement: FakeSvgElement,
      Map,
      MutationObserver: class {
        constructor(callback) { mutationCallback = callback; }
        disconnect() {}
        observe() {}
      },
      requestAnimationFrame: (callback) => {
        if (flushAnimationFrames) callback();
        else animationFrames.push(callback);
        return 1;
      },
      setInterval: (callback) => {
        routeIntervalCallback = callback;
        return 1;
      },
      Set,
      window,
    },
    document,
    flush() {
      while (animationFrames.length) animationFrames.shift()();
    },
    mutate(mutations) { mutationCallback(mutations); },
    get routeIntervalCleared() { return routeIntervalCleared; },
    runRouteInterval() {
      if (!routeIntervalCallback) throw new Error("Route interval was not registered");
      routeIntervalCallback();
    },
  };
}

function createTheme(background) {
  return {
    appearance: background === "#f6f6f6" ? "light" : "dark",
    id: "same-theme",
    name: "Same theme",
    art: { focusX: 0.5, focusY: 0.5, homeOpacity: 1, utilityOpacity: 0.4, workspaceOpacity: 0.2 },
    colors: {
      accent: "#308cca",
      background,
      glow: "#0099ff",
      line: "rgba(128, 200, 255, 0.6)",
      muted: "#696969",
      panel: "rgba(254, 254, 254, 0.9)",
      panelAlt: "rgba(233, 233, 233, 0.78)",
      text: "#000000",
    },
  };
}

test("stage black gold injection is a self-contained executable script", () => {
  const source = buildStageBlackGoldInjectionSource();

  assert.doesNotThrow(() => new Function(source));
  assert.match(source, new RegExp(STAGE_BLACK_GOLD_STYLE_ID));
  assert.match(source, new RegExp(STAGE_BLACK_GOLD_OVERLAY_ID));
  assert.match(source, /MutationObserver/);
  assert.match(source, /pointer-events:\s*none/);
  assert.match(source, /existingSkin\?\.destroy/);
  assert.match(source, /isBottomChromeSurface/);
  assert.doesNotMatch(source, /paseo-skin-center-beam|<svg/);
});

test("stage black gold reset always restores a hidden application root", () => {
  const source = buildStageBlackGoldResetSource();

  assert.doesNotThrow(() => new Function(source));
  assert.match(source, /removeProperty\("visibility"\)/);
  assert.match(source, /destroy/);
});

test("stage black gold injection embeds the project hero image", () => {
  const heroImageDataUrl = "data:image/png;base64,cGFzZW8=";
  const source = buildStageBlackGoldInjectionSource({ heroImageDataUrl });

  assert.doesNotThrow(() => new Function(source));
  assert.match(source, new RegExp(heroImageDataUrl));
  assert.match(source, /data-paseo-skin-layer=\\?"hero\\?"/);
});

test("renderer color scheme follows Paseo with a manifest fallback for older hosts", () => {
  const harness = createRendererHarness();
  vm.runInNewContext(
    buildStageBlackGoldInjectionSource({ theme: createTheme("#f6f6f6") }),
    harness.context,
  );
  const style = harness.document.getElementById(STAGE_BLACK_GOLD_STYLE_ID);
  assert.match(style.textContent, /color-scheme:\s*var\(--color-scheme, light\)/);
});

test("renderer route follows SPA pathname changes and cleans up its monitor", () => {
  const harness = createRendererHarness();
  vm.runInNewContext(buildStageBlackGoldInjectionSource(), harness.context);
  assert.equal(harness.document.documentElement.getAttribute("data-paseo-skin-route"), "home");

  harness.context.window.location.pathname = "/schedules";
  harness.runRouteInterval();
  assert.equal(harness.document.documentElement.getAttribute("data-paseo-skin-route"), "utility");

  harness.context.window.__PASEO_STAGE_BLACK_GOLD_SKIN__.destroy();
  assert.equal(harness.routeIntervalCleared, true);
});

test("reinjecting the same theme id replaces stale CSS when theme colors change", () => {
  const harness = createRendererHarness();
  const firstResult = vm.runInNewContext(
    buildStageBlackGoldInjectionSource({ theme: createTheme("#111111") }),
    harness.context,
  );
  const secondResult = vm.runInNewContext(
    buildStageBlackGoldInjectionSource({ theme: createTheme("#f6f6f6") }),
    harness.context,
  );
  const style = harness.document.getElementById(STAGE_BLACK_GOLD_STYLE_ID);

  assert.equal(firstResult, "installed");
  assert.equal(secondResult, "installed");
  assert.match(style.textContent, /#f6f6f6/);
  assert.doesNotMatch(style.textContent, /#111111/);
});

test("sidebar item backgrounds stay reversible across hover and selected states", () => {
  const harness = createRendererHarness({ flushAnimationFrames: true });
  const sidebarItem = new FakeElement("button");
  sidebarItem.setAttribute("aria-selected", "false");
  sidebarItem.setAttribute("data-testid", "sidebar-workspace-row-server:workspace");
  sidebarItem.computedStyle.backgroundColor = "rgb(233, 233, 236)";
  sidebarItem.rectangle = {
    bottom: 136,
    height: 36,
    left: 8,
    right: 437,
    top: 100,
    width: 429,
    x: 8,
    y: 100,
  };
  harness.document.documentElement.append(sidebarItem);

  vm.runInNewContext(buildStageBlackGoldInjectionSource({ theme: createTheme("#f6f6f6") }), harness.context);
  const style = harness.document.getElementById(STAGE_BLACK_GOLD_STYLE_ID);

  assert.equal(sidebarItem.style.getPropertyValue("background-color"), "");
  assert.match(style.textContent, /sidebar-workspace-row-[^}]+:hover/);
  assert.match(style.textContent, /sidebar-workspace-row-[^}]+\[aria-selected="true"\]/);
});

test("workspace row actions reserve room across legacy and current Paseo scrims", () => {
  const harness = createRendererHarness();

  vm.runInNewContext(buildStageBlackGoldInjectionSource({ theme: createTheme("#f6f6f6") }), harness.context);
  const style = harness.document.getElementById(STAGE_BLACK_GOLD_STYLE_ID);

  assert.match(
    style.textContent,
    /\[data-testid\^="sidebar-workspace-kebab-"\]\s*\{[^}]*background-color:\s*transparent\s*!important/,
  );
  assert.match(
    style.textContent,
    /\[data-testid\^="sidebar-workspace-row-"\]\s+\[id\^="sidebar-scrim-"\]\s+stop\s*\{[^}]*stop-color:\s*transparent\s*!important/,
  );
  assert.match(
    style.textContent,
    /\[data-testid="sidebar-workspace-trailing-scrim"\]\s*\{[^}]*display:\s*none\s*!important/,
  );
  assert.match(
    style.textContent,
    /div:has\(>\s*\[data-testid="sidebar-workspace-trailing-scrim"\]\)\s*\{[^}]*padding-right:\s*24px\s*!important/,
  );
});

test("global sidebar navigation uses a visible themed hover state", () => {
  const harness = createRendererHarness();

  vm.runInNewContext(buildStageBlackGoldInjectionSource({ theme: createTheme("#f6f6f6") }), harness.context);
  const style = harness.document.getElementById(STAGE_BLACK_GOLD_STYLE_ID);

  assert.match(style.textContent, /sidebar-global-new-workspace[^}]+:hover[^}]+var\(--colors-accent, #308cca\) 14%/);
  assert.match(style.textContent, /sidebar-sessions[^}]+:hover[^}]+var\(--colors-accent, #308cca\) 14%/);
  assert.match(style.textContent, /sidebar-schedules[^}]+:hover[^}]+var\(--colors-accent, #308cca\) 14%/);
  assert.match(style.textContent, /settings-sidebar[^}]+button:hover[^}]+var\(--colors-accent, #308cca\) 14%/);
});

test("user message selections stay visible on accent-filled bubbles", () => {
  const harness = createRendererHarness();

  vm.runInNewContext(buildStageBlackGoldInjectionSource({ theme: createTheme("#f6f6f6") }), harness.context);
  const style = harness.document.getElementById(STAGE_BLACK_GOLD_STYLE_ID);

  assert.match(
    style.textContent,
    /\[data-testid="user-message"\]::selection,\s*#root \[data-testid="user-message"\] ::selection\s*\{[^}]*background:\s*var\(--colors-foreground, #000000\)\s*!important;[^}]*color:\s*var\(--colors-surface0, #f6f6f6\)\s*!important/,
  );
});

test("filled interactive control labels keep accessible foreground contrast", () => {
  const harness = createRendererHarness({ flushAnimationFrames: true });
  const fixtures = [
    ["rgb(26, 26, 30)", "Selected segment"],
    ["rgb(176, 65, 56)", "Destructive action"],
  ];
  const controls = fixtures.map(([backgroundColor, textContent], index) => {
    const button = new FakeElement("button");
    button.computedStyle.backgroundColor = backgroundColor;
    button.computedStyle.color = "rgb(0, 0, 0)";
    button.computedStyle.cursor = "pointer";
    button.rectangle = {
      bottom: 160 + index * 48,
      height: 32,
      left: 900,
      right: 1060,
      top: 128 + index * 48,
      width: 160,
      x: 900,
      y: 128 + index * 48,
    };
    const label = new FakeElement("div");
    label.computedStyle.color = "rgb(255, 255, 255)";
    label.textContent = textContent;
    button.append(label);
    harness.document.documentElement.append(button);
    return { button, label };
  });

  vm.runInNewContext(buildStageBlackGoldInjectionSource({ theme: createTheme("#f6f6f6") }), harness.context);

  for (const { button, label } of controls) {
    assert.equal(button.style.getPropertyValue("color"), "#ffffff");
    assert.equal(label.style.getPropertyValue("color"), "");
  }
});

test("neutral backgrounds on interactive items never become persistent inline styles", () => {
  const harness = createRendererHarness({ flushAnimationFrames: true });
  const fixtures = [
    ["button", "sidebar-global-new-workspace"],
    ["button", "schedule-row-schedule-id"],
    ["div", "agent-row-host-agent-id"],
    ["button", "settings-host-section-projects"],
  ];
  const interactiveItems = fixtures.map(([tagName, testIdentifier], index) => {
    const item = new FakeElement(tagName);
    item.setAttribute("data-testid", testIdentifier);
    item.computedStyle.backgroundColor = "rgb(244, 244, 245)";
    item.computedStyle.cursor = "pointer";
    item.rectangle = {
      bottom: 180 + index * 44,
      height: 40,
      left: 480,
      right: 1120,
      top: 140 + index * 44,
      width: 640,
      x: 480,
      y: 140 + index * 44,
    };
    harness.document.documentElement.append(item);
    return item;
  });
  const staticSurface = new FakeElement("div");
  staticSurface.computedStyle.backgroundColor = "rgb(244, 244, 245)";
  staticSurface.rectangle = {
    bottom: 440,
    height: 120,
    left: 480,
    right: 920,
    top: 320,
    width: 440,
    x: 480,
    y: 320,
  };
  harness.document.documentElement.append(staticSurface);

  vm.runInNewContext(buildStageBlackGoldInjectionSource({ theme: createTheme("#f6f6f6") }), harness.context);

  for (const item of interactiveItems) {
    assert.equal(item.style.getPropertyValue("background-color"), "", item.getAttribute("data-testid"));
  }
  assert.equal(staticSurface.style.getPropertyValue("background-color"), "rgba(254, 254, 254, 0.9)");
});

test("native themes retain surfaces, selected text, semantic colors and live CSS tokens", () => {
  const harness = createRendererHarness();
  const root = harness.document.documentElement;
  const surface = new FakeElement();
  surface.computedStyle.backgroundColor = "rgb(31, 35, 33)";
  surface.computedStyle.color = "rgb(237, 242, 239)";
  surface.computedStyle["border-top-color"] = "rgb(44, 49, 46)";
  const selected = new FakeElement("button");
  selected.computedStyle.backgroundColor = "rgb(237, 242, 239)";
  selected.computedStyle.color = "rgb(24, 27, 26)";
  root.append(surface);
  root.append(selected);
  root.computedStyle["--colors-surface0"] = "#181b1a";
  root.computedStyle["--colors-foreground"] = "#edf2ef";

  vm.runInNewContext(buildStageBlackGoldInjectionSource({ theme: createTheme("#f6f6f6") }), harness.context);
  harness.flush();
  const style = harness.document.getElementById(STAGE_BLACK_GOLD_STYLE_ID);
  assert.match(style.textContent, /var\(--colors-surface0, #f6f6f6\)/);
  assert.match(style.textContent, /var\(--colors-popover,/);
  assert.match(style.textContent, /var\(--colors-border,/);
  for (const element of [surface, selected]) {
    assert.equal(element.style.properties.size, 0);
  }

  // Host theme changes reuse React nodes. There must be no previous-theme inline
  // foreground, background or border to mask the next theme's stylesheet.
  for (const [background, foreground] of [
    ["#ffffff", "#1a1a1e"], ["#181b1a", "#edf2ef"],
    ["#18181b", "#fafafa"], ["#0f172a", "#e2e8f0"],
    ["#faf9f5", "#141413"], ["#282c34", "#abb2bf"],
    ["#000000", "#ffffff"], ["#241238", "#f6e7ff"],
  ]) {
    root.computedStyle["--colors-surface0"] = background;
    root.computedStyle["--colors-foreground"] = foreground;
    harness.mutate([{ type: "attributes", target: root }]);
    harness.flush();
    assert.equal(surface.style.properties.size, 0);
    assert.equal(selected.style.properties.size, 0);
  }
});

test("chat find keeps an opaque surface and readable controls on native themes", () => {
  const harness = createRendererHarness();
  vm.runInNewContext(buildStageBlackGoldInjectionSource({ theme: createTheme("#f6f6f6") }), harness.context);
  const style = harness.document.getElementById(STAGE_BLACK_GOLD_STYLE_ID);
  assert.match(style.textContent, /#better-paseo-find \{[^}]*background: var\(--colors-popover,/);
  assert.match(style.textContent, /#better-paseo-find \{[^}]*color: var\(--colors-foreground,/);
  assert.match(style.textContent, /#better-paseo-find input \{[^}]*background: var\(--colors-surface1,/);
  assert.match(style.textContent, /#better-paseo-find::placeholder \{[^}]*var\(--colors-foreground-muted,/);
  assert.match(style.textContent, /#better-paseo-find button:hover \{[^}]*var\(--colors-accent,/);
});

test("floating drawers and lightboxes keep their own fill instead of the surface wash", () => {
  const harness = createRendererHarness();
  const root = harness.document.documentElement;
  root.computedStyle["--colors-surface0"] = "#000000";
  root.computedStyle["--colors-foreground"] = "#ffffff";
  const createSurface = (rectangle, computedStyle = {}) => {
    const element = new FakeElement();
    Object.assign(element.computedStyle, { backgroundColor: "rgb(28, 28, 30)", ...computedStyle });
    element.computedStyle["border-left-color"] = "rgba(255, 255, 255, 0.1)";
    element.rectangle = { ...rectangle, bottom: rectangle.top + rectangle.height };
    root.append(element);
    return element;
  };
  const floating = { position: "absolute", zIndex: "45", boxShadow: "rgba(0, 0, 0, 0.18) 0px 8px 24px 0px" };
  const pane = createSurface({ x: 400, top: 0, width: 1000, height: 900 });
  const positionedPane = createSurface({ x: 400, top: 0, width: 1000, height: 900 }, { position: "absolute", zIndex: "1" });
  const fullWidthDrawer = createSurface({ x: 400, top: 72, width: 1000, height: 828 }, floating);
  const sideDrawer = createSurface({ x: 1100, top: 72, width: 340, height: 828 }, floating);
  const modal = new FakeElement();
  modal.setAttribute("aria-modal", "true");
  const lightbox = new FakeElement();
  lightbox.computedStyle.backgroundColor = "rgb(0, 0, 0)";
  lightbox.rectangle = { x: 0, top: 0, width: 1440, height: 900, bottom: 900 };
  modal.append(lightbox);
  root.append(modal);

  vm.runInNewContext(buildStageBlackGoldInjectionSource(), harness.context);
  harness.flush();

  for (const surface of [pane, positionedPane]) {
    assert.match(surface.style.getPropertyValue("background-color"), /4%, transparent\)$/);
  }
  for (const layer of [fullWidthDrawer, sideDrawer, lightbox]) {
    for (const property of ["background-color", "background-image", "backdrop-filter", "border-left-color"]) {
      assert.equal(layer.style.getPropertyValue(property), "", property);
    }
  }
});

test("early fallback recoloring is removed when native theme tokens mount", () => {
  const harness = createRendererHarness();
  const root = harness.document.documentElement;
  const surface = new FakeElement();
  surface.computedStyle.backgroundColor = "rgb(244, 244, 245)";
  surface.computedStyle.color = "rgb(250, 250, 250)";
  root.append(surface);
  vm.runInNewContext(buildStageBlackGoldInjectionSource({ theme: createTheme("#f6f6f6") }), harness.context);
  harness.flush();
  assert.equal(surface.style.getPropertyValue("color"), "#000000");

  root.computedStyle["--colors-surface0"] = "#181b1a";
  root.computedStyle["--colors-foreground"] = "#edf2ef";
  const stylesheet = new FakeElement("style");
  harness.mutate([{ type: "childList", target: stylesheet, addedNodes: [{ parentElement: stylesheet }] }]);
  harness.flush();
  assert.equal(surface.style.getPropertyValue("color"), "");
  assert.equal(surface.style.getPropertyValue("background-color"), "");
  root.computedStyle["--colors-surface0"] = "";
  root.computedStyle["--colors-foreground"] = "";
  harness.mutate([{ type: "characterData", target: { parentElement: stylesheet } }]);
  harness.flush();
  assert.equal(surface.style.getPropertyValue("color"), "#000000");
});

test("native backdrop overrides stay live and are removed on destroy", () => {
  const harness = createRendererHarness();
  const root = harness.document.documentElement;
  root.computedStyle["--colors-surface0"] = "#000000";
  root.computedStyle["--colors-foreground"] = "#ffffff";
  const surface = new FakeElement();
  surface.style.setProperty("background-color", "rgb(0, 0, 0)");
  surface.rectangle = { width: 1000, height: 900, top: 0, bottom: 900, x: 400 };
  root.append(surface);
  vm.runInNewContext(buildStageBlackGoldInjectionSource(), harness.context);
  harness.flush();
  assert.match(surface.style.getPropertyValue("background-color"), /var\(--colors-surface0,/);
  harness.context.window.__PASEO_STAGE_BLACK_GOLD_SKIN__.destroy();
  assert.equal(surface.style.getPropertyValue("background-color"), "rgb(0, 0, 0)");
  assert.equal(surface.style.getPropertyPriority("background-color"), "");
  assert.equal(harness.document.getElementById(STAGE_BLACK_GOLD_STYLE_ID), null);
});

test("model brand icons keep their colors in every scene and restore on destroy", () => {
  const harness = createRendererHarness();
  const root = harness.document.documentElement;
  const agentTab = new FakeElement();
  agentTab.setAttribute("data-testid", "workspace-tab-agent_123");
  const kimiIcon = new FakeSvgElement("svg");
  kimiIcon.style.setProperty("color", "rgb(113, 113, 122)");
  const kimiPath = new FakeSvgElement("path");
  kimiPath.setAttribute("d", "M19.514 7.342C19.711 7.862");
  kimiPath.setAttribute("fill", "currentColor");
  kimiIcon.append(kimiPath);
  agentTab.append(kimiIcon);
  root.append(agentTab);

  const agyIcon = new FakeSvgElement("svg");
  const agyPath = new FakeSvgElement("path");
  agyPath.setAttribute("d", "M21.751 22.607c1.34 1.005");
  agyPath.setAttribute("fill", "currentColor");
  agyIcon.append(agyPath);
  agentTab.append(agyIcon);

  const providerRow = new FakeElement();
  providerRow.setAttribute("data-testid", "model-provider-claude-seed");
  const fallbackIcon = new FakeSvgElement("svg");
  fallbackIcon.setAttribute("fill", "none");
  fallbackIcon.setAttribute("stroke", "#71717a");
  const fallbackPath = new FakeSvgElement("path");
  fallbackPath.setAttribute("d", "M12 8V4H8");
  fallbackPath.setAttribute("stroke", "#71717a");
  fallbackIcon.append(fallbackPath);
  providerRow.append(fallbackIcon);
  root.append(providerRow);

  const settingsRow = new FakeElement();
  settingsRow.setAttribute("data-testid", "settings-host-section-agents");
  const settingsIcon = new FakeSvgElement("svg");
  const settingsPath = new FakeSvgElement("path");
  settingsPath.setAttribute("d", "M12 8V4H8");
  settingsIcon.append(settingsPath);
  settingsRow.append(settingsIcon);
  root.append(settingsRow);

  vm.runInNewContext(buildStageBlackGoldInjectionSource({ theme: createTheme("#f6f6f6") }), harness.context);
  harness.flush();

  assert.equal(kimiIcon.style.getPropertyValue("color"), "#7c3aed");
  assert.equal(kimiIcon.style.getPropertyPriority("color"), "important");
  assert.equal(agyIcon.style.getPropertyValue("color"), "#3186ff");
  assert.equal(fallbackIcon.style.getPropertyValue("color"), "#0891b2");
  assert.equal(fallbackIcon.style.getPropertyValue("stroke"), "#0891b2");
  assert.equal(fallbackPath.style.getPropertyValue("stroke"), "#0891b2");
  assert.equal(settingsIcon.style.getPropertyValue("color"), "");

  const codexIcon = new FakeSvgElement("svg");
  codexIcon.setAttribute("fill", "var(--colors-foreground-muted)");
  const codexPath = new FakeSvgElement("path");
  codexPath.setAttribute("d", "M21.55 10.004a5.416");
  codexIcon.append(codexPath);
  harness.mutate([{ type: "childList", target: root, addedNodes: [codexIcon] }]);
  harness.flush();
  assert.equal(codexIcon.style.getPropertyValue("color"), "#10a37f");
  assert.equal(codexIcon.style.getPropertyValue("fill"), "#10a37f");

  const traeIcon = new FakeSvgElement("svg");
  const traePath = new FakeSvgElement("path");
  traePath.setAttribute("d", "M24 20.541H3.428v-3.426");
  traeIcon.append(traePath);
  harness.mutate([{ type: "childList", target: root, addedNodes: [traeIcon] }]);
  harness.flush();
  assert.equal(traeIcon.style.getPropertyValue("color"), "#2563eb");

  harness.context.window.__PASEO_STAGE_BLACK_GOLD_SKIN__.destroy();
  assert.equal(kimiIcon.style.getPropertyValue("color"), "rgb(113, 113, 122)");
  assert.equal(kimiIcon.style.getPropertyPriority("color"), "");
  assert.equal(agyIcon.style.getPropertyValue("color"), "");
  assert.equal(fallbackIcon.style.getPropertyValue("color"), "");
  assert.equal(fallbackIcon.style.getPropertyValue("stroke"), "");
  assert.equal(fallbackPath.style.getPropertyValue("stroke"), "");
  assert.equal(codexIcon.style.getPropertyValue("color"), "");
  assert.equal(codexIcon.style.getPropertyValue("fill"), "");
  assert.equal(codexIcon.getAttribute("fill"), "var(--colors-foreground-muted)");
  assert.equal(traeIcon.style.getPropertyValue("color"), "");
});

test("Seed and DeepSeek fallback icons use brand artwork and restore on destroy", () => {
  const harness = createRendererHarness();
  const root = harness.document.documentElement;
  const createFallbackIcon = () => {
    const icon = new FakeSvgElement("svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("fill", "none");
    icon.setAttribute("stroke", "#71717a");
    const path = new FakeSvgElement("path");
    path.setAttribute("d", "M12 8V4H8");
    path.setAttribute("stroke", "#71717a");
    icon.append(path);
    return { icon, path };
  };

  const seedRow = new FakeElement();
  seedRow.setAttribute("data-testid", "model-provider-seed");
  const { icon: seedIcon, path: seedPath } = createFallbackIcon();
  seedRow.append(seedIcon);
  root.append(seedRow);

  const deepSeekRow = new FakeElement();
  deepSeekRow.setAttribute("data-testid", "model-row-deepseek-superrelay/ark/deepseek-v4");
  const { icon: deepSeekIcon, path: deepSeekPath } = createFallbackIcon();
  deepSeekIcon.style.setProperty("stroke", "rgb(113, 113, 122)");
  deepSeekRow.append(deepSeekIcon);
  root.append(deepSeekRow);

  vm.runInNewContext(buildStageBlackGoldInjectionSource(), harness.context);
  harness.flush();

  assert.equal(seedIcon.children.length, 4);
  assert.deepEqual(
    seedIcon.children.map((path) => path.getAttribute("fill")),
    ["#1E37FC", "#37E1BE", "#A569FF", "#1E37FC"],
  );
  assert.match(seedIcon.children[0].getAttribute("d"), /^M5\.31 15\.756/);
  assert.equal(seedIcon.getAttribute("fill"), null);
  assert.equal(seedIcon.getAttribute("stroke"), null);

  assert.equal(deepSeekIcon.children.length, 1);
  assert.match(deepSeekIcon.children[0].getAttribute("d"), /^M23\.748 4\.482/);
  assert.equal(deepSeekIcon.children[0].getAttribute("fill"), "#4D6BFE");
  assert.equal(deepSeekIcon.getAttribute("stroke"), null);
  assert.equal(deepSeekIcon.style.getPropertyValue("stroke"), "");

  vm.runInNewContext(
    buildStageBlackGoldInjectionSource({
      theme: { ...createTheme("#123456"), id: "alternate-theme" },
    }),
    harness.context,
  );
  harness.flush();
  assert.equal(seedIcon.children.length, 4);
  assert.equal(deepSeekIcon.children.length, 1);

  harness.context.window.__PASEO_STAGE_BLACK_GOLD_SKIN__.destroy();
  assert.equal(seedIcon.children[0], seedPath);
  assert.equal(seedIcon.getAttribute("fill"), "none");
  assert.equal(seedIcon.getAttribute("stroke"), "#71717a");
  assert.equal(deepSeekIcon.children[0], deepSeekPath);
  assert.equal(deepSeekIcon.getAttribute("fill"), "none");
  assert.equal(deepSeekIcon.getAttribute("stroke"), "#71717a");
  assert.equal(deepSeekIcon.style.getPropertyValue("stroke"), "rgb(113, 113, 122)");
});

test("profile rows with fallback icons use Seed and DeepSeek brand artwork", () => {
  const harness = createRendererHarness();
  const root = harness.document.documentElement;
  const createFallbackIcon = () => {
    const icon = new FakeSvgElement("svg");
    icon.setAttribute("fill", "none");
    icon.setAttribute("stroke", "#71717a");
    const path = new FakeSvgElement("path");
    path.setAttribute("d", "M12 8V4H8");
    path.setAttribute("stroke", "#71717a");
    icon.append(path);
    return { icon, path };
  };

  const seedPickerRow = new FakeElement();
  seedPickerRow.setAttribute("data-testid", "model-profile-row-agent_profile_seed");
  seedPickerRow.textContent = "Seed Serving Dev Test 20261128\nSeed · Seed Serving Dev Test 20261128 · Bypass · High";
  const { icon: seedPickerIcon, path: seedPickerPath } = createFallbackIcon();
  seedPickerRow.append(seedPickerIcon);
  root.append(seedPickerRow);

  const deepSeekSettingsRow = new FakeElement();
  deepSeekSettingsRow.setAttribute("data-testid", "agent-profile-row-agent_profile_deepseek");
  deepSeekSettingsRow.textContent = "DeepSeek V4.1 Flash 1214\nDeepSeek · Bypass\n省 Claude 用量时的执行型子 Agent";
  const { icon: deepSeekSettingsIcon, path: deepSeekSettingsPath } = createFallbackIcon();
  deepSeekSettingsRow.append(deepSeekSettingsIcon);
  root.append(deepSeekSettingsRow);

  const claudeRow = new FakeElement();
  claudeRow.setAttribute("data-testid", "model-profile-row-agent_profile_opus");
  claudeRow.textContent = "Opus 5.5\nClaude · Opus 5.5 · Bypass · Extra high";
  const claudeIcon = new FakeSvgElement("svg");
  const claudePath = new FakeSvgElement("path");
  claudePath.setAttribute("d", "M4.709 15.955l4.72-2.647");
  claudeIcon.append(claudePath);
  claudeRow.append(claudeIcon);
  root.append(claudeRow);

  vm.runInNewContext(buildStageBlackGoldInjectionSource(), harness.context);
  harness.flush();

  assert.equal(seedPickerIcon.children.length, 4);
  assert.match(seedPickerIcon.children[0].getAttribute("d"), /^M5\.31 15\.756/);
  assert.equal(deepSeekSettingsIcon.children.length, 1);
  assert.match(deepSeekSettingsIcon.children[0].getAttribute("d"), /^M23\.748 4\.482/);
  assert.equal(claudeIcon.children[0], claudePath);

  harness.context.window.__PASEO_STAGE_BLACK_GOLD_SKIN__.destroy();
  assert.equal(seedPickerIcon.children[0], seedPickerPath);
  assert.equal(deepSeekSettingsIcon.children[0], deepSeekSettingsPath);
});

test("stage black gold verification checks renderer safety and theme identity", () => {
  const source = buildStageBlackGoldVerificationSource({ expectedThemeId: "stage-black-gold" });

  assert.doesNotThrow(() => new Function(source));
  assert.match(source, /rootVisibility/);
  assert.match(source, /overlayPointerEvents/);
  assert.match(source, /horizontalOverflow/);
  assert.match(source, /stage-black-gold/);
});
