import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.169.0/build/three.module.js";

/**
 * Motion & 3D Botanical Atmosphere Engine
 * - Lenis smooth scroll synchronized with GSAP ScrollTrigger
 * - Lightweight Three.js floating botanical motes + soft silk ribbon plane
 * - Respects prefers-reduced-motion and pauses during modals / background tabs
 */

const prefersReducedMotion =
  typeof window !== "undefined" &&
  window.matchMedia &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let lenis = null;
let activeScrollTriggers = [];
let threeState = null;
let scrollVelocity = 0;
let pointerTargetX = 0;
let pointerTargetY = 0;

// ============================================================================
// 1. Lenis + GSAP ScrollTrigger Setup
// ============================================================================

function initLenisAndGsap() {
  const gsap = window.gsap;
  const ScrollTrigger = window.ScrollTrigger;
  const Lenis = window.Lenis;

  if (gsap && ScrollTrigger) {
    gsap.registerPlugin(ScrollTrigger);
  }

  if (Lenis && !prefersReducedMotion) {
    lenis = new Lenis({
      lerp: 0.09,
      smoothWheel: true,
      syncTouch: false,
      touchMultiplier: 1.35
    });

    lenis.on("scroll", (e) => {
      scrollVelocity = e?.velocity || 0;
      if (ScrollTrigger) ScrollTrigger.update();
    });

    if (gsap) {
      gsap.ticker.add((time) => {
        lenis.raf(time * 1000);
      });
      gsap.ticker.lagSmoothing(0);
    } else {
      const rafLoop = (time) => {
        lenis.raf(time);
        requestAnimationFrame(rafLoop);
      };
      requestAnimationFrame(rafLoop);
    }
  }
}

export function scrollToTopImmediate() {
  if (lenis) {
    lenis.scrollTo(0, { immediate: true });
  } else {
    window.scrollTo(0, 0);
  }
}

export function pauseScrollAndScene() {
  if (lenis) lenis.stop();
  if (threeState) threeState.paused = true;
}

export function resumeScrollAndScene() {
  if (lenis) lenis.start();
  if (threeState) {
    threeState.paused = false;
    threeState.startLoop();
  }
}

// ============================================================================
// 2. Three.js Botanical Ambient Canvas (Mobile-safe DPR & Low Draw Calls)
// ============================================================================

function createSoftPetalTexture() {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(255, 255, 255, 0.95)");
  grad.addColorStop(0.42, "rgba(255, 255, 255, 0.45)");
  grad.addColorStop(1, "rgba(255, 255, 255, 0)");

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(size / 2, size / 2, size * 0.44, size * 0.34, Math.PI / 6, 0, Math.PI * 2);
  ctx.fill();

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

function initThreeBackground() {
  if (prefersReducedMotion) return;
  const canvas = document.getElementById("three-ambient-canvas");
  if (!canvas) return;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: false,
      powerPreference: "low-power"
    });
  } catch {
    return;
  }

  const isMobile = window.innerWidth < 768;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight, false);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 100);
  camera.position.z = 12;

  // Floating botanical motes / soft petals
  const count = isMobile ? 38 : 68;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const seeds = new Float32Array(count);

  const spreadX = isMobile ? 12 : 20;
  const spreadY = 16;

  for (let i = 0; i < count; i += 1) {
    positions[i * 3] = (Math.random() - 0.5) * spreadX;
    positions[i * 3 + 1] = (Math.random() - 0.5) * spreadY;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 6;
    seeds[i] = Math.random() * Math.PI * 2;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  const material = new THREE.PointsMaterial({
    size: isMobile ? 0.52 : 0.62,
    map: createSoftPetalTexture(),
    vertexColors: true,
    transparent: true,
    opacity: 0.52,
    depthWrite: false
  });

  const points = new THREE.Points(geometry, material);
  scene.add(points);

  // Subtle 3D flowing botanical silk ribbon mesh in far background
  const ribbonGeo = new THREE.PlaneGeometry(24, 9, 28, 10);
  const ribbonMat = new THREE.MeshBasicMaterial({
    color: 0xc3cfaf,
    transparent: true,
    opacity: 0.08,
    wireframe: false,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const ribbon = new THREE.Mesh(ribbonGeo, ribbonMat);
  ribbon.position.set(0, 0.5, -4);
  ribbon.rotation.x = -0.35;
  scene.add(ribbon);

  const baseRibbonZ = new Float32Array(ribbonGeo.attributes.position.count);
  for (let i = 0; i < baseRibbonZ.length; i += 1) {
    baseRibbonZ[i] = ribbonGeo.attributes.position.getZ(i);
  }

  const applyPalette = (isDark) => {
    const palette = isDark
      ? [new THREE.Color("#b8c7a3"), new THREE.Color("#e8e2d5"), new THREE.Color("#7f8f69")]
      : [new THREE.Color("#7f8e68"), new THREE.Color("#535a45"), new THREE.Color("#b9b09a")];

    const colorAttr = geometry.attributes.color;
    for (let i = 0; i < count; i += 1) {
      const c = palette[i % palette.length];
      colorAttr.setXYZ(i, c.r, c.g, c.b);
    }
    colorAttr.needsUpdate = true;

    ribbonMat.color.set(isDark ? "#9cb084" : "#9aa884");
    ribbonMat.opacity = isDark ? 0.065 : 0.095;
    material.opacity = isDark ? 0.44 : 0.54;
  };

  const initialDark = document.documentElement.getAttribute("data-theme") === "dark";
  applyPalette(initialDark);

  let rafId = null;
  const clock = new THREE.Clock();

  const renderFrame = () => {
    if (!threeState || threeState.paused || document.hidden) {
      rafId = null;
      return;
    }

    const t = clock.getElapsedTime();
    const posAttr = geometry.attributes.position;
    const velBoost = Math.max(-0.04, Math.min(0.04, scrollVelocity * 0.0012));

    for (let i = 0; i < count; i += 1) {
      const idx = i * 3;
      const seed = seeds[i];
      let x = posAttr.array[idx] + Math.sin(t * 0.35 + seed) * 0.0035;
      let y = posAttr.array[idx + 1] + 0.0055 + velBoost;

      if (y > spreadY / 2) y = -spreadY / 2;
      if (y < -spreadY / 2) y = spreadY / 2;
      if (x > spreadX / 2) x = -spreadX / 2;
      if (x < -spreadX / 2) x = spreadX / 2;

      posAttr.array[idx] = x;
      posAttr.array[idx + 1] = y;
    }
    posAttr.needsUpdate = true;

    // Gentle ribbon undulation
    const rPos = ribbonGeo.attributes.position;
    for (let i = 0; i < rPos.count; i += 1) {
      const rx = rPos.getX(i);
      const ry = rPos.getY(i);
      const wave = Math.sin(rx * 0.32 + t * 0.45) * 0.65 + Math.cos(ry * 0.4 + t * 0.35) * 0.35;
      rPos.setZ(i, baseRibbonZ[i] + wave);
    }
    rPos.needsUpdate = true;

    // Smooth camera parallax
    camera.position.x += (pointerTargetX * 0.45 - camera.position.x) * 0.04;
    camera.position.y += (-pointerTargetY * 0.3 - camera.position.y) * 0.04;
    scrollVelocity *= 0.92;

    renderer.render(scene, camera);
    rafId = requestAnimationFrame(renderFrame);
  };

  const startLoop = () => {
    if (!rafId && threeState && !threeState.paused && !document.hidden) {
      rafId = requestAnimationFrame(renderFrame);
    }
  };

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
  });

  if (!isMobile) {
    window.addEventListener(
      "pointermove",
      (e) => {
        pointerTargetX = (e.clientX / window.innerWidth - 0.5) * 2;
        pointerTargetY = (e.clientY / window.innerHeight - 0.5) * 2;
      },
      { passive: true }
    );
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) startLoop();
  });

  threeState = {
    paused: false,
    applyPalette,
    startLoop
  };

  startLoop();
}

export function syncEffectsTheme(isDark) {
  if (threeState?.applyPalette) {
    threeState.applyPalette(isDark);
  }
}

// ============================================================================
// 3. GSAP + ScrollTrigger View Choreography
// ============================================================================

function clearActiveScrollTriggers() {
  activeScrollTriggers.forEach((st) => st.kill());
  activeScrollTriggers = [];
}

export function animateViewEntrance(viewKey) {
  const gsap = window.gsap;
  const ScrollTrigger = window.ScrollTrigger;
  if (!gsap || prefersReducedMotion) return;

  clearActiveScrollTriggers();

  const viewMap = {
    login: "#view-login",
    inappBlocker: "#view-inapp-blocker",
    weddingSelector: "#view-wedding-selector",
    weddingFolders: "#view-wedding-folders",
    folderMedia: "#view-folder-media"
  };

  const rootSel = viewMap[viewKey];
  if (!rootSel) return;
  const rootEl = document.querySelector(rootSel);
  if (!rootEl) return;

  // 1. Watercolor wash gentle bloom & ScrollTrigger scrub parallax
  const washes = rootEl.querySelectorAll(".watercolor-svg");
  washes.forEach((wash) => {
    gsap.fromTo(
      wash,
      { opacity: 0, scale: 0.94 },
      { opacity: 1, scale: 1, duration: 0.9, ease: "power2.out", clearProps: "transform" }
    );

    if (ScrollTrigger) {
      const st = gsap.to(wash, {
        yPercent: 14,
        ease: "none",
        scrollTrigger: {
          trigger: wash.parentElement,
          start: "top top",
          end: "bottom top",
          scrub: 0.8
        }
      });
      if (st.scrollTrigger) activeScrollTriggers.push(st.scrollTrigger);
    }
  });

  // 2. Hero headline & script stagger
  const heroItems = rootEl.querySelectorAll(
    ".watercolor-stage h1, .watercolor-stage .font-script, .watercolor-stage button, .watercolor-stage p"
  );
  if (heroItems.length > 0) {
    gsap.fromTo(
      heroItems,
      { y: 18, opacity: 0 },
      {
        y: 0,
        opacity: 1,
        duration: 0.65,
        stagger: 0.06,
        ease: "power2.out",
        clearProps: "transform,opacity"
      }
    );
  }

  // 3. Sage Details Band reveal via ScrollTrigger
  if (ScrollTrigger && viewKey === "weddingFolders") {
    const sageItems = rootEl.querySelectorAll(".band-sage > div > *");
    if (sageItems.length > 0) {
      const anim = gsap.fromTo(
        sageItems,
        { y: 20, opacity: 0 },
        {
          y: 0,
          opacity: 1,
          duration: 0.6,
          stagger: 0.08,
          ease: "power2.out",
          clearProps: "transform,opacity",
          scrollTrigger: {
            trigger: rootEl.querySelector(".band-sage"),
            start: "top 86%",
            once: true
          }
        }
      );
      if (anim.scrollTrigger) activeScrollTriggers.push(anim.scrollTrigger);
    }
  }

  // 4. Folder / Wedding Cards ScrollTrigger batch reveal
  const cards = rootEl.querySelectorAll(".folder-card");
  if (cards.length > 0 && ScrollTrigger) {
    gsap.set(cards, { opacity: 0, y: 24 });
    const batched = ScrollTrigger.batch(cards, {
      start: "top 90%",
      once: true,
      onEnter: (batch) => {
        gsap.to(batch, {
          opacity: 1,
          y: 0,
          duration: 0.55,
          stagger: 0.08,
          ease: "power2.out",
          clearProps: "transform,opacity"
        });
      }
    });
    activeScrollTriggers.push(...batched);
  }

  if (ScrollTrigger) {
    ScrollTrigger.refresh();
  }
}

export function animateMediaBatch(tileElements) {
  const gsap = window.gsap;
  const ScrollTrigger = window.ScrollTrigger;
  if (!gsap || !tileElements || tileElements.length === 0 || prefersReducedMotion) return;

  if (!ScrollTrigger) {
    gsap.fromTo(
      tileElements,
      { opacity: 0, scale: 0.96 },
      { opacity: 1, scale: 1, duration: 0.35, stagger: 0.02, ease: "power2.out", clearProps: "transform,opacity" }
    );
    return;
  }

  gsap.set(tileElements, { opacity: 0, y: 16, scale: 0.97 });
  const batched = ScrollTrigger.batch(tileElements, {
    start: "top 94%",
    once: true,
    onEnter: (batch) => {
      gsap.to(batch, {
        opacity: 1,
        y: 0,
        scale: 1,
        duration: 0.4,
        stagger: 0.025,
        ease: "power2.out",
        clearProps: "transform,opacity"
      });
    }
  });
  activeScrollTriggers.push(...batched);
  ScrollTrigger.refresh();
}

export function initEffects() {
  initLenisAndGsap();
  initThreeBackground();
}
