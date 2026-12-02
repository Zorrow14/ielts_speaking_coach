/**
 * The measurements, written to run INSIDE a page (RESPONSIVE_PLAN.md section A).
 *
 * `measurePage` is passed to Playwright's `page.evaluate`, which sends its
 * source text to the browser. So it must be completely self-contained: it may
 * not refer to anything outside its own body (no imports, no module constants).
 * Node strips the type annotations when it loads this file, so the text that
 * reaches the browser is plain JavaScript.
 *
 * Output rule (RESPONSIVE_PLAN.md D-v item 4): numbers and selectors only. A
 * selector is a tag plus class names (`div.card.result`), never an id's value,
 * never text content, never an attribute value. Nothing a person typed or read
 * can end up in a result.
 */

export type Failure = {
  selector: string;
  index: number;
  numbers: Record<string, number | string | boolean>;
};

export type Check = {
  /** False when the criterion does not apply to this page or cell. */
  applicable: boolean;
  pass: boolean;
  failures: Failure[];
  note?: string;
};

export type PageReport = {
  info: Record<string, number | string | boolean | null>;
  checks: Record<string, Check>;
};

export type MeasureOptions = {
  /** Which checks to run, by criterion id. */
  want: string[];
  /** Whether the A10 dock criterion is a pass or fail here (its five viewports). */
  dockStrict: boolean;
  /** This page is a practice fixture with a `.dock`. */
  hasDock: boolean;
};

export function measurePage(options: MeasureOptions): PageReport {
  const want = new Set(options.want);
  const info: Record<string, number | string | boolean | null> = {};
  const checks: Record<string, Check> = {};

  // ---- helpers (kept inside: this function is serialised to the browser) ----
  const all = (selector: string): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>(selector));
  const visible = (el: Element): boolean =>
    el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const round = (n: number): number => Math.round(n * 100) / 100;
  const describe = (el: Element): string => {
    const classes = Array.from(el.classList)
      .filter((name) => /^[A-Za-z0-9_-]{1,40}$/.test(name))
      .slice(0, 4);
    return el.tagName.toLowerCase() + classes.map((name) => "." + name).join("");
  };
  const indexAmong = (el: Element, selector: string): number =>
    Array.from(document.querySelectorAll(selector)).indexOf(el);
  const newCheck = (applicable = true): Check => ({ applicable, pass: true, failures: [] });
  const fail = (check: Check, failure: Failure): void => {
    check.pass = false;
    check.failures.push(failure);
  };
  // A MODAL dialog (showModal) makes the rest of the page inert; a plain open
  // dialog does not. `dialog:modal` tells them apart; very old engines throw on it.
  const modalDialog = (): HTMLElement | null => {
    try {
      return document.querySelector<HTMLElement>("dialog:modal");
    } catch {
      return document.querySelector<HTMLElement>("dialog[open]");
    }
  };
  const jump = (top: number): void => window.scrollTo({ top, left: 0, behavior: "instant" as ScrollBehavior });

  const de = document.documentElement;
  const nav = document.querySelector<HTMLElement>(".nav");
  const tabs = document.querySelector<HTMLElement>(".nav__tabs");
  const sidebar = document.querySelector<HTMLElement>(".nav__sidebar");
  const bottomBar = !!tabs && getComputedStyle(tabs).display !== "none" && !!nav && visible(tabs);
  const sidebarShown = !!sidebar && getComputedStyle(sidebar).display !== "none";

  // The browser's default font size, as media queries see it: a probe with
  // font-size: medium is not affected by the page's own html font-size.
  const probe = document.createElement("span");
  probe.setAttribute("style", "font-size:medium;position:absolute;visibility:hidden");
  probe.textContent = "x";
  document.body.appendChild(probe);
  const defaultPx = parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  const remPx = parseFloat(getComputedStyle(de).fontSize);

  info.viewportWidth = window.innerWidth;
  info.viewportHeight = window.innerHeight;
  info.devicePixelRatio = window.devicePixelRatio;
  info.defaultFontPx = defaultPx;
  info.rootFontPx = remPx;
  info.bottomBar = bottomBar;
  info.sidebar = sidebarShown;

  // ---- info: .shell padding (safe-area evidence, Stage 2) ----
  const shell = document.querySelector<HTMLElement>(".shell");
  if (shell) {
    const style = getComputedStyle(shell);
    info.shellPaddingLeft = round(parseFloat(style.paddingLeft));
    info.shellPaddingRight = round(parseFloat(style.paddingRight));
    info.shellWidth = round(shell.getBoundingClientRect().width);
  }

  // ---- A1: no horizontal overflow ----
  if (want.has("A1")) {
    const check = newCheck();
    const scrollWidth = de.scrollWidth;
    const clientWidth = de.clientWidth;
    if (scrollWidth > clientWidth) {
      fail(check, { selector: "html", index: 0, numbers: { scrollWidth, clientWidth } });
      const offenders = Array.from(document.body.querySelectorAll<HTMLElement>("*"))
        .filter((el) => visible(el) && !el.closest(".table-scroll"))
        .map((el) => ({ el, right: el.getBoundingClientRect().right }))
        .filter((item) => item.right > clientWidth + 0.5)
        .sort((a, b) => b.right - a.right)
        .slice(0, 5);
      offenders.forEach((item, rank) => {
        fail(check, {
          selector: describe(item.el),
          index: rank,
          numbers: { right: round(item.right), over: round(item.right - clientWidth) },
        });
      });
    }
    checks.A1 = check;
  }

  // ---- A1b: nothing pokes out of its own box ----
  if (want.has("A1b")) {
    const check = newCheck();
    const subjects = ".badge, .tag, .button, .chip, .status, .delta, .error-ref__code, .estimate-note, h1, h2, h3, h4, p";
    const containers = ".card, .result, .criterion, .indicator, .dock, .login__card";
    const list = all(subjects);
    list.forEach((el, index) => {
      if (el.closest(".table-scroll") || !visible(el)) return;
      const container = el.parentElement ? el.parentElement.closest<HTMLElement>(containers) : null;
      if (!container) return;
      const right = el.getBoundingClientRect().right;
      const limit = container.getBoundingClientRect().right;
      if (right > limit + 0.5) {
        fail(check, {
          selector: describe(el),
          index,
          numbers: { right: round(right), containerRight: round(limit), over: round(right - limit), container: describe(container) },
        });
      }
    });
    checks.A1b = check;
  }

  // ---- A2: tap targets (decision 4 list) ----
  if (want.has("A2")) {
    const check = newCheck();
    const selector =
      ".button, .icon-button, .chip, .segmented__option, .disclosure > summary, .nav__link, .nav__tab, .nav__brand, .error-ref__code, .settings-links a";
    all(selector).forEach((el, index) => {
      if (!visible(el)) return;
      // The hit area of a segmented option is the input overlaid on it.
      const target = el.classList.contains("segmented__option")
        ? (el.querySelector("input") as HTMLElement | null) ?? el
        : el;
      const box = target.getBoundingClientRect();
      const width = round(box.width);
      const height = round(box.height);
      if (width < 44 || height < 44) {
        fail(check, { selector: describe(el), index, numbers: { width, height } });
      }
    });
    checks.A2 = check;
  }

  // ---- A3: inputs at least 16px ----
  if (want.has("A3")) {
    const check = newCheck();
    all("input, select, textarea").forEach((el, index) => {
      const type = (el.getAttribute("type") ?? "").toLowerCase();
      if (type === "hidden" || type === "radio" || type === "checkbox") return;
      const size = round(parseFloat(getComputedStyle(el).fontSize));
      if (size < 16) fail(check, { selector: describe(el), index, numbers: { fontSize: size } });
    });
    checks.A3 = check;
  }

  // ---- A4: nothing hidden behind a fixed bar ----
  const main = document.querySelector<HTMLElement>("main");
  if (want.has("A4a")) {
    const check = newCheck(bottomBar && !!main);
    if (check.applicable && main) {
      jump(de.scrollHeight);
      let maxBottom = 0;
      main.querySelectorAll<HTMLElement>("*").forEach((el) => {
        if (!visible(el) || el.closest(".visually-hidden")) return;
        if (getComputedStyle(el).position === "fixed") return;
        const bottom = el.getBoundingClientRect().bottom;
        if (bottom > maxBottom) maxBottom = bottom;
      });
      const navTop = (nav as HTMLElement).getBoundingClientRect().top;
      if (maxBottom > navTop + 0.5) {
        fail(check, { selector: "main", index: 0, numbers: { lastBottom: round(maxBottom), navTop: round(navTop), scrollY: round(window.scrollY) } });
      }
      jump(0);
    }
    checks.A4a = check;
  }

  if (want.has("A4b") || want.has("A4c")) {
    const modal = modalDialog();
    const scope: ParentNode = modal ?? document;
    const focusables = Array.from(
      scope.querySelectorAll<HTMLElement>(
        'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => visible(el) && !(el as HTMLButtonElement).disabled);

    // Where to hit-test. A block-level element: the centre of its box. An INLINE
    // element that wraps (a link split over two lines) has a bounding box whose
    // centre is in the gap between the lines, so use the centre of its first line box.
    const hitPoint = (el: HTMLElement): { x: number; y: number } => {
      const inline = getComputedStyle(el).display === "inline";
      const first = inline ? el.getClientRects()[0] : undefined;
      const box = first ?? el.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    };
    const covered = (el: HTMLElement): string | null => {
      const { x, y } = hitPoint(el);
      if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return "offscreen";
      const hit = document.elementFromPoint(x, y);
      if (!hit) return "nothing";
      if (hit === el || el.contains(hit)) return null;
      const label = el.closest("label");
      if (label && label.contains(hit)) return null;
      if (hit.closest(".nav")) return "nav";
      if (hit.closest(".dock")) return "dock";
      if (hit.closest("dialog")) return "dialog";
      return "other";
    };
    const entirelyOutside = (el: HTMLElement): boolean => {
      const box = el.getBoundingClientRect();
      return box.bottom <= 0 || box.top >= window.innerHeight || box.right <= 0 || box.left >= window.innerWidth;
    };

    if (want.has("A4b")) {
      const check = newCheck();
      let fallbackScrolls = 0;
      focusables.forEach((el, index) => {
        el.focus();
        // WebKit does not scroll a programmatically focused element into view, while a
        // keyboard focus move scrolls in every browser. Only when the element is entirely
        // off screen after focus() (the browser did not scroll) do what the browser does
        // for keyboard focus: scroll it into view, minimally. An element that is on screen
        // but covered is NOT rescued: it still fails.
        let focusScrolled = false;
        if (entirelyOutside(el)) {
          el.scrollIntoView({ block: "nearest", behavior: "instant" as ScrollBehavior });
          focusScrolled = true;
          fallbackScrolls += 1;
        }
        const by = covered(el);
        if (by) fail(check, { selector: describe(el), index, numbers: { coveredBy: by, focusScrolled } });
      });
      info.a4bFallbackScrolls = fallbackScrolls;
      (document.activeElement as HTMLElement | null)?.blur();
      jump(0);
      checks.A4b = check;
    }
    if (want.has("A4c")) {
      const check = newCheck();
      focusables.forEach((el, index) => {
        // The skip link is off-screen by design until it has focus, so scrolling it
        // into view without focus must not count against it. A4b and X-skip-link
        // still check it, focused. Nothing else is excluded from A4c.
        if (el.classList.contains("skip-link")) return;
        el.scrollIntoView({ block: "end", behavior: "instant" as ScrollBehavior });
        const by = covered(el);
        if (by) fail(check, { selector: describe(el), index, numbers: { coveredBy: by } });
      });
      jump(0);
      checks.A4c = check;
    }
  }

  // ---- X-skip-link: present, first focusable, and 44px tall and on screen when focused ----
  if (want.has("X-skip-link")) {
    // With a modal <dialog open> the page outside it is inert and cannot take focus:
    // correct behaviour, so the check does not apply there.
    const check = newCheck(modalDialog() === null);
    const link = document.querySelector<HTMLElement>("a.skip-link");
    if (!check.applicable) {
      // Nothing to measure.
    } else if (!link) {
      fail(check, { selector: "a.skip-link", index: 0, numbers: { present: false } });
    } else {
      const first = Array.from(
        document.querySelectorAll<HTMLElement>('a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex]:not([tabindex="-1"])'),
      ).find((el) => el.getClientRects().length > 0);
      link.focus();
      const box = link.getBoundingClientRect();
      const height = round(box.height);
      const inside =
        box.left >= -0.5 && box.top >= -0.5 && box.right <= window.innerWidth + 0.5 && box.bottom <= window.innerHeight + 0.5;
      const focused = document.activeElement === link;
      if (first !== link || height < 44 || !inside || !focused) {
        fail(check, {
          selector: "a.skip-link",
          index: 0,
          numbers: {
            firstFocusable: first === link,
            focused,
            height,
            insideViewport: inside,
            left: round(box.left),
            top: round(box.top),
            right: round(box.right),
          },
        });
      }
      link.blur();
      jump(0);
    }
    checks["X-skip-link"] = check;
  }

  // ---- A8: the sidebar never scrolls or clips ----
  if (want.has("A8")) {
    const check = newCheck(!!sidebar);
    if (sidebar) {
      const expected =
        window.innerWidth >= 48 * defaultPx && window.innerHeight >= 38 * defaultPx && window.innerHeight >= 608;
      if (expected !== sidebarShown) {
        fail(check, {
          selector: describe(sidebar),
          index: 0,
          numbers: { expectedSidebar: expected, actualSidebar: sidebarShown, innerHeight: window.innerHeight, innerWidth: window.innerWidth },
        });
      }
      if (sidebarShown) {
        const box = sidebar.getBoundingClientRect();
        const last = sidebar.lastElementChild as HTMLElement | null;
        const lastBottom = last ? last.getBoundingClientRect().bottom : 0;
        info.sidebarScrollHeight = sidebar.scrollHeight;
        info.sidebarClientHeight = sidebar.clientHeight;
        info.sidebarLastBottom = round(lastBottom - box.top);
        if (
          sidebar.scrollHeight > sidebar.clientHeight ||
          lastBottom - box.top > sidebar.clientHeight + 0.5 ||
          lastBottom > window.innerHeight + 0.5
        ) {
          fail(check, {
            selector: describe(sidebar),
            index: 0,
            numbers: {
              scrollHeight: sidebar.scrollHeight,
              clientHeight: sidebar.clientHeight,
              lastBottom: round(lastBottom - box.top),
              innerHeight: window.innerHeight,
            },
          });
        }
      }
    }
    checks.A8 = check;
  }

  // ---- A9: the bottom bar never covers content ----
  if (want.has("A9")) {
    const check = newCheck(bottomBar);
    if (bottomBar && nav) {
      const navHeight = nav.getBoundingClientRect().height;
      const content = document.querySelector<HTMLElement>(".app__content");
      const padding = content ? parseFloat(getComputedStyle(content).paddingBottom) : 0;
      // env(safe-area-inset-bottom) is 0 in a desktop browser.
      const expectedHeight = 4 * remPx + 1;
      info.navHeight = round(navHeight);
      info.contentPaddingBottom = round(padding);
      if (Math.abs(navHeight - expectedHeight) > 0.5 || padding < navHeight - 0.5) {
        fail(check, {
          selector: ".nav",
          index: 0,
          numbers: { navHeight: round(navHeight), expectedHeight: round(expectedHeight), contentPaddingBottom: round(padding) },
        });
      }
    }
    checks.A9 = check;
  }

  // ---- A10: the dock leaves the question readable ----
  if (want.has("A10")) {
    const dock = document.querySelector<HTMLElement>(".dock");
    const question = document.querySelector<HTMLElement>(".question-sheet, .cue-card");
    const check = newCheck(options.hasDock && !!dock && !!question);
    if (check.applicable && dock && question) {
      const navTop = bottomBar && nav ? nav.getBoundingClientRect().top : Number.POSITIVE_INFINITY;
      const visibleHeight = (): number => {
        const q = question.getBoundingClientRect();
        const d = dock.getBoundingClientRect();
        return Math.min(q.bottom, d.top, navTop) - Math.max(q.top, 0);
      };
      const stuckAt = (): boolean => {
        const offset = parseFloat(getComputedStyle(dock).bottom);
        if (!Number.isFinite(offset) || getComputedStyle(dock).position !== "sticky") return false;
        return Math.abs(dock.getBoundingClientRect().bottom - (window.innerHeight - offset)) <= 1;
      };
      jump(0);
      const atTop = round(visibleHeight());
      let stuckY: number | null = null;
      const maxScroll = Math.max(0, de.scrollHeight - window.innerHeight);
      for (let y = 0; y <= maxScroll; y += 4) {
        jump(y);
        if (stuckAt()) {
          stuckY = y;
          break;
        }
      }
      const atStuck = stuckY === null ? null : round(visibleHeight());
      jump(0);
      const dockHeight = round(dock.getBoundingClientRect().height);
      info.dockHeight = dockHeight;
      info.questionVisibleAtTop = atTop;
      info.questionVisibleWhenStuck = atStuck;
      info.dockStuckAt = stuckY;
      const worst = atStuck === null ? atTop : Math.min(atTop, atStuck);
      if (options.dockStrict && worst < 96) {
        fail(check, {
          selector: describe(dock),
          index: 0,
          numbers: { visibleAtTop: atTop, visibleWhenStuck: atStuck === null ? -1 : atStuck, dockHeight, threshold: 96 },
        });
      }
      if (!options.dockStrict) check.note = "informational at this viewport";
    }
    checks.A10 = check;
  }

  // ---- extras recorded for the Stage 2 evidence ----
  if (want.has("X-button-height")) {
    const check = newCheck();
    let tallest = 0;
    all(".button").forEach((el, index) => {
      if (!visible(el)) return;
      const height = round(el.getBoundingClientRect().height);
      if (height > tallest) tallest = height;
      if (height > 56 && window.innerWidth >= 390) {
        fail(check, { selector: describe(el), index, numbers: { height } });
      }
    });
    info.maxButtonHeight = tallest;
    checks["X-button-height"] = check;
  }

  if (want.has("X-field-height")) {
    const check = newCheck();
    all(".auth-form .field, .settings-form .field, .save-phrase .field").forEach((el, index) => {
      if (!visible(el)) return;
      const box = el.getBoundingClientRect();
      let bottom = box.top;
      Array.from(el.children).forEach((child) => {
        const childBottom = child.getBoundingClientRect().bottom;
        if (childBottom > bottom) bottom = childBottom;
      });
      const content = round(bottom - box.top);
      const height = round(box.height);
      if (height - content > 2) {
        fail(check, { selector: describe(el), index, numbers: { height, content, extra: round(height - content) } });
      }
    });
    checks["X-field-height"] = check;
  }

  if (want.has("X-sheet-fit")) {
    const dialog = document.querySelector<HTMLElement>("dialog[open]");
    const check = newCheck(!!dialog && bottomBar);
    if (check.applicable && dialog) {
      const body = dialog.querySelector<HTMLElement>(".dialog__body");
      const numbers = {
        scrollHeight: dialog.scrollHeight,
        clientHeight: dialog.clientHeight,
        bodyScrollHeight: body ? body.scrollHeight : 0,
        bodyClientHeight: body ? body.clientHeight : 0,
      };
      info.sheetScrollHeight = numbers.scrollHeight;
      info.sheetClientHeight = numbers.clientHeight;
      info.sheetBodyScrollHeight = numbers.bodyScrollHeight;
      info.sheetBodyClientHeight = numbers.bodyClientHeight;
      if (numbers.scrollHeight > numbers.clientHeight || numbers.bodyScrollHeight > numbers.bodyClientHeight) {
        fail(check, { selector: describe(dialog), index: 0, numbers });
      }
    }
    checks["X-sheet-fit"] = check;
  }

  // Unused in some branches; indexAmong is kept for selectors that need a
  // position within a specific list.
  void indexAmong;
  return { info, checks };
}

/**
 * Chart criterion A5, measured on the hydrated progress fixture. Run in the
 * page after each viewport change.
 */
export function measureCharts(): {
  charts: Array<{ clientWidth: number; containerWidth: number; canvasWidth: number; expectedCanvasWidth: number }>;
} {
  const dpr = window.devicePixelRatio;
  const charts = Array.from(document.querySelectorAll<HTMLCanvasElement>(".chart canvas")).map((canvas) => {
    const container = canvas.parentElement as HTMLElement;
    return {
      clientWidth: canvas.clientWidth,
      containerWidth: container.clientWidth,
      canvasWidth: canvas.width,
      expectedCanvasWidth: Math.round(canvas.clientWidth * dpr),
    };
  });
  return { charts };
}
