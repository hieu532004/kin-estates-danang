import React, { useEffect, useRef, useState, useCallback } from "react";
import { createPortal } from "react-dom";

/* ============================================================================
   1. INSTANT RAM PHOTO PRELOADER + ZERO-FLASH SMOOTH PHOTO
   ============================================================================ */
const decodedPhotoCache = new Set<string>();
const failedPhotoCache = new Set<string>();
const inFlightPhotoPreloads = new Map<string, Promise<boolean>>();
const hotBitmapRefs = new Map<string, HTMLImageElement>();
const HOT_BITMAP_MAX = 96;

function retainDecodedBitmap(url: string, img?: HTMLImageElement) {
  decodedPhotoCache.add(url);
  failedPhotoCache.delete(url);
  if (img) {
    if (hotBitmapRefs.has(url)) hotBitmapRefs.delete(url);
    hotBitmapRefs.set(url, img);
    if (hotBitmapRefs.size > HOT_BITMAP_MAX) {
      const oldest = hotBitmapRefs.keys().next().value;
      if (oldest) hotBitmapRefs.delete(oldest);
    }
  }
}

export function isPhotoReadyInMemory(url?: string): boolean {
  const clean = url?.trim();
  return Boolean(clean && decodedPhotoCache.has(clean));
}

export function preloadPhoto(url?: string, priority: "high" | "auto" | "low" = "auto"): Promise<boolean> {
  const clean = url?.trim();
  if (!clean || typeof window === "undefined") return Promise.resolve(false);
  if (decodedPhotoCache.has(clean)) return Promise.resolve(true);
  if (inFlightPhotoPreloads.has(clean)) return inFlightPhotoPreloads.get(clean)!;

  const task = new Promise<boolean>((resolve) => {
    const img = new Image();
    img.decoding = "async";
    if (priority !== "auto") {
      try {
        (img as any).fetchPriority = priority;
      } catch {
        // Ignore browsers without fetchPriority property
      }
    }
    const finishOk = () => {
      retainDecodedBitmap(clean, img);
      inFlightPhotoPreloads.delete(clean);
      resolve(true);
    };
    const finishFail = () => {
      inFlightPhotoPreloads.delete(clean);
      resolve(false);
    };
    img.onload = () => {
      if (typeof img.decode === "function") {
        img.decode().then(finishOk).catch(finishOk);
      } else {
        finishOk();
      }
    };
    img.onerror = finishFail;
    img.src = clean;
    if (img.complete && img.naturalWidth > 0) {
      finishOk();
    }
  });

  inFlightPhotoPreloads.set(clean, task);
  return task;
}

export function preloadPhotoUrls(
  urls: Array<string | undefined | null>,
  opts?: { immediateCount?: number; priority?: "high" | "auto" | "low"; staggerMs?: number }
): () => void {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of urls) {
    const clean = raw?.trim();
    if (!clean || seen.has(clean) || decodedPhotoCache.has(clean)) continue;
    seen.add(clean);
    unique.push(clean);
  }
  if (!unique.length || typeof window === "undefined") return () => {};

  const immediateCount = opts?.immediateCount ?? 3;
  const priority = opts?.priority ?? "auto";
  const staggerMs = opts?.staggerMs ?? 120;
  const timers: number[] = [];

  unique.slice(0, immediateCount).forEach((u, idx) => {
    void preloadPhoto(u, idx === 0 ? priority : "auto");
  });

  unique.slice(immediateCount).forEach((u, idx) => {
    const t = window.setTimeout(() => {
      void preloadPhoto(u, "low");
    }, staggerMs * (idx + 1));
    timers.push(t);
  });

  return () => {
    timers.forEach((t) => window.clearTimeout(t));
  };
}

export type SmoothPhotoProps = Pick<
  React.ImgHTMLAttributes<HTMLImageElement>,
  "src" | "className" | "loading" | "style" | "onClick" | "fetchPriority" | "draggable"
> & {
  alt: string;
  unavailableText: string;
  fallbackStyle?: React.CSSProperties;
  keepPrevious?: boolean;
};

export const SmoothPhoto: React.FC<SmoothPhotoProps> = ({
  src,
  alt,
  unavailableText,
  fallbackStyle,
  keepPrevious = false,
  className,
  style,
  loading,
  fetchPriority,
  ...imageProps
}) => {
  const [useFallbackRaw, setUseFallbackRaw] = useState(false);
  const [failedSource, setFailedSource] = useState<string>();
  const [loadedSrc, setLoadedSrc] = useState<string | undefined>(() => {
    const initial = src?.trim();
    return initial && decodedPhotoCache.has(initial) ? initial : undefined;
  });
  const [stagedSrc, setStagedSrc] = useState<string | undefined>(() => src?.trim());
  const imgRef = useRef<HTMLImageElement>(null);

  const rawTrimmed = src?.trim();
  const mediaIdMatch = rawTrimmed?.match(/(?:^|--)([a-f0-9]{64})\.(?:jpe?g|png|webp)$/i);
  const rawFallbackUrl = mediaIdMatch ? `/api/telegram/media/${mediaIdMatch[1].toLowerCase()}` : undefined;
  const activeSource = useFallbackRaw && rawFallbackUrl ? rawFallbackUrl : rawTrimmed;

  useEffect(() => {
    setUseFallbackRaw(false);
    setFailedSource(undefined);
    if (!rawTrimmed) return;
    if (decodedPhotoCache.has(rawTrimmed)) {
      setLoadedSrc(rawTrimmed);
      setStagedSrc(rawTrimmed);
      return;
    }
    if (!keepPrevious || !stagedSrc || failedPhotoCache.has(stagedSrc)) {
      setStagedSrc(rawTrimmed);
      return;
    }
    let cancelled = false;
    void preloadPhoto(rawTrimmed, fetchPriority === "high" ? "high" : "auto").then((ok) => {
      if (cancelled) return;
      if (ok) {
        setLoadedSrc(rawTrimmed);
        setStagedSrc(rawTrimmed);
      } else if (rawFallbackUrl) {
        setUseFallbackRaw(true);
        setStagedSrc(rawFallbackUrl);
      } else {
        setStagedSrc(rawTrimmed);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [rawTrimmed, keepPrevious, fetchPriority, rawFallbackUrl]);

  const effectiveSource = keepPrevious
    ? (activeSource && decodedPhotoCache.has(activeSource) ? activeSource : (stagedSrc || activeSource))
    : activeSource;

  useEffect(() => {
    if (effectiveSource && decodedPhotoCache.has(effectiveSource)) {
      setLoadedSrc(effectiveSource);
      return;
    }
    if (imgRef.current && imgRef.current.complete && imgRef.current.naturalWidth > 0 && effectiveSource) {
      retainDecodedBitmap(effectiveSource, imgRef.current);
      setLoadedSrc(effectiveSource);
    }
  }, [effectiveSource]);

  if (effectiveSource && effectiveSource !== failedSource) {
    const isLoaded = loadedSrc === effectiveSource || decodedPhotoCache.has(effectiveSource);
    return (
      <img
        ref={imgRef}
        {...imageProps}
        src={effectiveSource}
        alt={alt}
        loading={loading}
        fetchPriority={fetchPriority}
        decoding="async"
        className={`${className || ""} kin-smooth-img ${isLoaded ? "is-loaded" : ""}`.trim()}
        style={style}
        onLoad={(e) => {
          retainDecodedBitmap(effectiveSource, e.currentTarget);
          setLoadedSrc(effectiveSource);
        }}
        onError={() => {
          failedPhotoCache.add(effectiveSource);
          if (!useFallbackRaw && rawFallbackUrl && effectiveSource !== rawFallbackUrl) {
            setUseFallbackRaw(true);
            setStagedSrc(rawFallbackUrl);
          } else {
            setFailedSource(effectiveSource);
          }
        }}
      />
    );
  }

  return (
    <span
      className={className}
      role={alt ? "img" : undefined}
      aria-label={alt ? `${alt}. ${unavailableText}` : undefined}
      aria-hidden={alt ? undefined : true}
      style={{
        display: "grid",
        placeItems: "center",
        textAlign: "center",
        boxSizing: "border-box",
        background: "var(--bg-sand, #E8E3D8)",
        color: "var(--text-primary, #16191E)",
        fontSize: "0.75rem",
        padding: "0.35rem",
        ...fallbackStyle
      }}
    >
      {unavailableText}
    </span>
  );
};

/* ============================================================================
   2. SWIPE-DOWN BOTTOM SHEET / DIALOG WRAPPER (Facebook / Airbnb / iOS Physics)
   - Smooth 60/120fps direct-DOM finger tracking via refs (0 React re-renders during drag)
   - Backdrop dims dynamically as you pull down; flick or drag > 84px glides off smoothly
   - Locks body scroll cleanly & closes on Escape / backdrop tap
   ============================================================================ */
export interface SwipeBottomSheetProps {
  open: boolean;
  onClose: () => void;
  disabled?: boolean;
  sheetClassName?: string;
  backdropClassName?: string;
  ariaLabelledBy?: string;
  ariaLabel?: string;
  showHandle?: boolean;
  allowBodyDrag?: boolean;
  children: React.ReactNode;
}

export const SwipeBottomSheet: React.FC<SwipeBottomSheetProps> = ({
  open,
  onClose,
  disabled = false,
  sheetClassName = "",
  backdropClassName = "",
  ariaLabelledBy,
  ariaLabel,
  showHandle = true,
  allowBodyDrag = true,
  children
}) => {
  const [closing, setClosing] = useState(false);
  const backdropRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const dragState = useRef<{
    active: boolean;
    startY: number;
    startX: number;
    lastY: number;
    startTime: number;
    locked: "none" | "y" | "cancel";
    dy: number;
  }>({ active: false, startY: 0, startX: 0, lastY: 0, startTime: 0, locked: "none", dy: 0 });
  const closeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (open) setClosing(false);
    return () => {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    };
  }, [open]);

  const triggerClose = useCallback(() => {
    if (disabled || closing) return;
    setClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      setClosing(false);
      onClose();
    }, 210);
  }, [disabled, closing, onClose]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") triggerClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, triggerClose]);

  const isTargetScrollableScrolled = (target: EventTarget | null): boolean => {
    let el = target as HTMLElement | null;
    const sheetEl = sheetRef.current;
    while (el && el !== sheetEl) {
      if (el.classList?.contains("leaflet-container") || el.closest?.(".leaflet-container")) {
        return true;
      }
      const style = window.getComputedStyle(el);
      const canScrollY = (style.overflowY === "auto" || style.overflowY === "scroll") && el.scrollHeight > el.clientHeight + 2;
      if (canScrollY && el.scrollTop > 2) {
        return true;
      }
      el = el.parentElement;
    }
    return false;
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (disabled || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    const isHandleArea = Boolean(target?.closest?.(".kin-sheet-handle-zone, .kin-dialog-topbar"));
    if (!isHandleArea && (!allowBodyDrag || isTargetScrollableScrolled(target))) return;
    if (target?.closest?.("input, textarea, select")) return;

    const t = e.touches[0];
    dragState.current = {
      active: true,
      startY: t.clientY,
      startX: t.clientX,
      lastY: t.clientY,
      startTime: Date.now(),
      locked: isHandleArea ? "y" : "none",
      dy: 0
    };
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const st = dragState.current;
    if (!st.active || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dy = t.clientY - st.startY;
    const dx = t.clientX - st.startX;

    if (st.locked === "none") {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
        st.locked = "cancel";
        st.active = false;
        return;
      }
      if (dy > 8) {
        st.locked = "y";
      } else if (dy < -8) {
        st.locked = "cancel";
        st.active = false;
        return;
      } else {
        return;
      }
    }

    if (st.locked === "y") {
      const clampedDy = Math.max(0, dy);
      st.dy = clampedDy;
      st.lastY = t.clientY;
      if (sheetRef.current) {
        sheetRef.current.style.transition = "none";
        sheetRef.current.style.transform = `translate3d(0, ${clampedDy}px, 0)`;
      }
      if (backdropRef.current) {
        backdropRef.current.style.transition = "none";
        backdropRef.current.style.opacity = String(Math.max(0.15, 1 - clampedDy / 360));
      }
    }
  };

  const handleTouchEnd = () => {
    const st = dragState.current;
    if (!st.active) return;
    st.active = false;

    const sheetEl = sheetRef.current;
    const backdropEl = backdropRef.current;
    if (st.locked !== "y" || st.dy <= 0) {
      if (sheetEl) {
        sheetEl.style.transition = "";
        sheetEl.style.transform = "";
      }
      if (backdropEl) {
        backdropEl.style.transition = "";
        backdropEl.style.opacity = "";
      }
      return;
    }

    const elapsed = Math.max(1, Date.now() - st.startTime);
    const velocity = st.dy / elapsed;
    const shouldDismiss = st.dy > 88 || velocity > 0.48;

    if (shouldDismiss) {
      if (sheetEl) {
        sheetEl.style.transition = "transform 0.22s cubic-bezier(0.32, 0.72, 0, 1)";
        sheetEl.style.transform = "translate3d(0, 105%, 0)";
      }
      if (backdropEl) {
        backdropEl.style.transition = "opacity 0.2s ease";
        backdropEl.style.opacity = "0";
      }
      closeTimerRef.current = window.setTimeout(() => {
        if (sheetEl) {
          sheetEl.style.transition = "";
          sheetEl.style.transform = "";
        }
        if (backdropEl) {
          backdropEl.style.transition = "";
          backdropEl.style.opacity = "";
        }
        onClose();
      }, 210);
    } else {
      if (sheetEl) {
        sheetEl.style.transition = "transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)";
        sheetEl.style.transform = "translate3d(0, 0, 0)";
      }
      if (backdropEl) {
        backdropEl.style.transition = "opacity 0.24s ease";
        backdropEl.style.opacity = "1";
      }
      window.setTimeout(() => {
        if (sheetEl) {
          sheetEl.style.transition = "";
          sheetEl.style.transform = "";
        }
        if (backdropEl) {
          backdropEl.style.transition = "";
          backdropEl.style.opacity = "";
        }
      }, 290);
    }
  };

  if (!open) return null;

  const sheetNode = (
    <div
      ref={backdropRef}
      className={`homii-dialog-backdrop kin-sheet-backdrop ${closing ? "is-closing" : ""} ${backdropClassName}`.trim()}
      onClick={triggerClose}
    >
      <div
        ref={sheetRef}
        className={`kin-swipe-sheet ${closing ? "is-closing" : ""} ${sheetClassName}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={ariaLabelledBy}
        aria-label={ariaLabel}
        onClick={(e) => e.stopPropagation()}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
      >
        {showHandle && (
          <div className="kin-sheet-handle-zone" aria-hidden="true">
            <span className="kin-sheet-handle-pill" />
          </div>
        )}
        {children}
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(sheetNode, document.body) : sheetNode;
};

/* ============================================================================
   3. FACEBOOK-STYLE FULLSCREEN SWIPEABLE PHOTO LIGHTBOX
   - 1:1 finger tracking horizontal swipe (next/prev) + vertical swipe up/down to dismiss!
   - Double-tap to zoom (2.2x) + single-tap to hide/show HUD chrome
   - Automatic adjacent photo preloading (0ms lag when flipping!)
   ============================================================================ */
export interface FacebookPhotoLightboxProps {
  open: boolean;
  photos: string[];
  activeIndex: number;
  title: string;
  closeLabel: string;
  swipeHintLabel: string;
  unavailableText: string;
  onSelectIndex: (nextIndex: number) => void;
  onClose: () => void;
}

export const FacebookPhotoLightbox: React.FC<FacebookPhotoLightboxProps> = ({
  open,
  photos,
  activeIndex,
  title,
  closeLabel,
  swipeHintLabel,
  unavailableText,
  onSelectIndex,
  onClose
}) => {
  const [closing, setClosing] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [zoomed, setZoomed] = useState(false);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const backdropRef = useRef<HTMLDivElement>(null);
  const imgWrapRef = useRef<HTMLDivElement>(null);
  const thumbsRef = useRef<HTMLDivElement>(null);
  const lastTapRef = useRef<number>(0);
  const tapTimerRef = useRef<number | null>(null);
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startTime: number;
    axis: "none" | "x" | "y" | "pan";
    dx: number;
    dy: number;
    basePanX: number;
    basePanY: number;
  }>({ active: false, startX: 0, startY: 0, startTime: 0, axis: "none", dx: 0, dy: 0, basePanX: 0, basePanY: 0 });

  // Reset zoom when switching photos or opening
  useEffect(() => {
    setZoomed(false);
    setPanOffset({ x: 0, y: 0 });
    if (open) setClosing(false);
  }, [activeIndex, open]);

  // Preload adjacent & remaining photos into decoded RAM cache for 0ms instant swiping
  useEffect(() => {
    if (!open || photos.length <= 1) return;
    const ordered = [
      photos[(activeIndex + 1) % photos.length],
      photos[(activeIndex - 1 + photos.length) % photos.length],
      photos[(activeIndex + 2) % photos.length],
      ...photos
    ];
    return preloadPhotoUrls(ordered, { immediateCount: 3, priority: "high", staggerMs: 90 });
  }, [open, activeIndex, photos]);

  // Auto-center active thumbnail
  useEffect(() => {
    if (!open || !thumbsRef.current) return;
    const activeBtn = thumbsRef.current.children[activeIndex] as HTMLElement | undefined;
    activeBtn?.scrollIntoView?.({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [open, activeIndex]);

  const smoothClose = useCallback(() => {
    if (closing) return;
    setClosing(true);
    window.setTimeout(() => {
      setClosing(false);
      onClose();
    }, 180);
  }, [closing, onClose]);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    dragRef.current = {
      active: true,
      startX: t.clientX,
      startY: t.clientY,
      startTime: Date.now(),
      axis: zoomed ? "pan" : "none",
      dx: 0,
      dy: 0,
      basePanX: panOffset.x,
      basePanY: panOffset.y
    };
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const st = dragRef.current;
    if (!st.active || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - st.startX;
    const dy = t.clientY - st.startY;
    st.dx = dx;
    st.dy = dy;

    if (st.axis === "pan") {
      const nextX = Math.max(-220, Math.min(220, st.basePanX + dx));
      const nextY = Math.max(-220, Math.min(220, st.basePanY + dy));
      if (imgWrapRef.current) {
        imgWrapRef.current.style.transition = "none";
        imgWrapRef.current.style.transform = `translate3d(${nextX}px, ${nextY}px, 0) scale(2.15)`;
      }
      return;
    }

    if (st.axis === "none") {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      st.axis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
    }

    if (st.axis === "x" && imgWrapRef.current) {
      const resistance = photos.length <= 1 ? 0.25 : 0.92;
      imgWrapRef.current.style.transition = "none";
      imgWrapRef.current.style.transform = `translate3d(${dx * resistance}px, 0, 0)`;
    } else if (st.axis === "y" && imgWrapRef.current && backdropRef.current) {
      const scale = Math.max(0.76, 1 - Math.abs(dy) / 850);
      const opacity = Math.max(0.1, 1 - Math.abs(dy) / 310);
      imgWrapRef.current.style.transition = "none";
      imgWrapRef.current.style.transform = `translate3d(0, ${dy}px, 0) scale(${scale})`;
      backdropRef.current.style.transition = "none";
      backdropRef.current.style.backgroundColor = `rgba(6, 9, 13, ${(0.97 * opacity).toFixed(3)})`;
    }
  };

  const handleTouchEnd = () => {
    const st = dragRef.current;
    if (!st.active) return;
    st.active = false;
    const wrap = imgWrapRef.current;
    const bd = backdropRef.current;
    const elapsed = Math.max(1, Date.now() - st.startTime);

    if (st.axis === "pan") {
      setPanOffset({
        x: Math.max(-220, Math.min(220, st.basePanX + st.dx)),
        y: Math.max(-220, Math.min(220, st.basePanY + st.dy))
      });
      return;
    }

    // Tap detection (double-tap to zoom, single-tap to toggle chrome)
    if (st.axis === "none" && Math.abs(st.dx) < 8 && Math.abs(st.dy) < 8) {
      const now = Date.now();
      if (now - lastTapRef.current < 280) {
        if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
        lastTapRef.current = 0;
        setZoomed((z) => {
          const next = !z;
          if (!next) setPanOffset({ x: 0, y: 0 });
          return next;
        });
      } else {
        lastTapRef.current = now;
        tapTimerRef.current = window.setTimeout(() => {
          setChromeVisible((v) => !v);
        }, 280);
      }
      return;
    }

    // Vertical swipe -> Facebook-style fly-off dismiss
    if (st.axis === "y") {
      const vy = Math.abs(st.dy) / elapsed;
      if (Math.abs(st.dy) > 82 || vy > 0.45) {
        const dir = st.dy > 0 ? 1 : -1;
        if (wrap) {
          wrap.style.transition = "transform 0.2s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.18s ease";
          wrap.style.transform = `translate3d(0, ${dir * 420}px, 0) scale(0.75)`;
          wrap.style.opacity = "0";
        }
        if (bd) {
          bd.style.transition = "background-color 0.2s ease, opacity 0.2s ease";
          bd.style.opacity = "0";
        }
        window.setTimeout(() => onClose(), 190);
        return;
      }
      if (wrap) {
        wrap.style.transition = "transform 0.26s cubic-bezier(0.22, 1, 0.36, 1)";
        wrap.style.transform = "translate3d(0, 0, 0) scale(1)";
      }
      if (bd) {
        bd.style.transition = "background-color 0.24s ease";
        bd.style.backgroundColor = "rgba(6, 9, 13, 0.97)";
      }
      return;
    }

    // Horizontal swipe -> smooth slide next / prev
    if (st.axis === "x" && photos.length > 1) {
      const vx = Math.abs(st.dx) / elapsed;
      if (st.dx < -52 || (st.dx < -22 && vx > 0.38)) {
        const nextIdx = (activeIndex + 1) % photos.length;
        if (wrap) {
          wrap.style.transition = "transform 0.14s ease-out, opacity 0.14s ease-out";
          wrap.style.transform = "translate3d(-110px, 0, 0)";
          wrap.style.opacity = "0.25";
        }
        window.setTimeout(() => {
          onSelectIndex(nextIdx);
          if (wrap) {
            wrap.style.transition = "none";
            wrap.style.transform = "translate3d(60px, 0, 0)";
            wrap.style.opacity = "0.4";
            requestAnimationFrame(() => {
              wrap.style.transition = "transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease";
              wrap.style.transform = "translate3d(0, 0, 0)";
              wrap.style.opacity = "1";
            });
          }
        }, 120);
        return;
      }
      if (st.dx > 52 || (st.dx > 22 && vx > 0.38)) {
        const prevIdx = activeIndex === 0 ? photos.length - 1 : activeIndex - 1;
        if (wrap) {
          wrap.style.transition = "transform 0.14s ease-out, opacity 0.14s ease-out";
          wrap.style.transform = "translate3d(110px, 0, 0)";
          wrap.style.opacity = "0.25";
        }
        window.setTimeout(() => {
          onSelectIndex(prevIdx);
          if (wrap) {
            wrap.style.transition = "none";
            wrap.style.transform = "translate3d(-60px, 0, 0)";
            wrap.style.opacity = "0.4";
            requestAnimationFrame(() => {
              wrap.style.transition = "transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease";
              wrap.style.transform = "translate3d(0, 0, 0)";
              wrap.style.opacity = "1";
            });
          }
        }, 120);
        return;
      }
    }

    if (wrap) {
      wrap.style.transition = "transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)";
      wrap.style.transform = "translate3d(0, 0, 0)";
    }
  };

  if (!open || !photos[activeIndex]) return null;

  const lightboxNode = (
    <div
      ref={backdropRef}
      className={`kin-photo-lightbox ${closing ? "is-closing" : ""} ${chromeVisible ? "" : "is-chrome-hidden"}`.trim()}
      role="dialog"
      aria-modal="true"
      aria-label="Fullscreen apartment gallery"
      onClick={smoothClose}
    >
      <div className="kin-plb-top" onClick={(e) => e.stopPropagation()}>
        <span className="kin-plb-counter">
          {activeIndex + 1} / {photos.length}
        </span>
        <span className="kin-plb-title">{title}</span>
        <button
          type="button"
          className="kin-plb-close"
          onClick={smoothClose}
          aria-label={closeLabel}
        >
          <span>{closeLabel}</span>
          <span>✕</span>
        </button>
      </div>

      <div
        className="kin-plb-stage"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
      >
        {photos.length > 1 && !zoomed && (
          <button
            type="button"
            className="kin-plb-nav prev"
            onClick={() => onSelectIndex(activeIndex === 0 ? photos.length - 1 : activeIndex - 1)}
            aria-label="Previous photo"
          >
            ‹
          </button>
        )}

        <div
          ref={imgWrapRef}
          className="kin-plb-img-wrap"
          style={
            zoomed
              ? {
                  transform: `translate3d(${panOffset.x}px, ${panOffset.y}px, 0) scale(2.15)`,
                  transition: "transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)"
                }
              : undefined
          }
          onDoubleClick={() => {
            setZoomed((z) => {
              const next = !z;
              if (!next) setPanOffset({ x: 0, y: 0 });
              return next;
            });
          }}
        >
          <SmoothPhoto
            src={photos[activeIndex]}
            alt={`${title} - ${activeIndex + 1}`}
            fetchPriority="high"
            loading="eager"
            keepPrevious={true}
            draggable={false}
            unavailableText={unavailableText}
            fallbackStyle={{ width: "min(85vw, 560px)", aspectRatio: "16 / 10", borderRadius: "14px" }}
            className="kin-plb-img"
          />
        </div>

        {photos.length > 1 && !zoomed && (
          <button
            type="button"
            className="kin-plb-nav next"
            onClick={() => onSelectIndex((activeIndex + 1) % photos.length)}
            aria-label="Next photo"
          >
            ›
          </button>
        )}

        {chromeVisible && !zoomed && (
          <div className="kin-plb-swipe-hint">{swipeHintLabel}</div>
        )}
      </div>

      {photos.length > 1 && (
        <div className="kin-plb-thumbs-bar" onClick={(e) => e.stopPropagation()}>
          <div className="kin-plb-thumbs" ref={thumbsRef}>
            {photos.map((img, i) => (
              <button
                key={`${img}-${i}`}
                type="button"
                className={`kin-plb-thumb ${i === activeIndex ? "active" : ""}`}
                onClick={() => onSelectIndex(i)}
                aria-label={`Photo ${i + 1}`}
              >
                <SmoothPhoto
                  src={img}
                  alt={`${title} #${i + 1}`}
                  loading="eager"
                  unavailableText={unavailableText}
                  fallbackStyle={{ width: "100%", height: "100%" }}
                />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return typeof document !== "undefined" ? createPortal(lightboxNode, document.body) : lightboxNode;
};

/* ============================================================================
   4. FAST IN-CARD SWIPEABLE PHOTO CAROUSEL (Airbnb / Facebook Style)
   - Swipe left/right directly on apartment cards on phones to preview photos fast!
   - Preloads next photo on first touch so card swiping feels instant
   ============================================================================ */
export interface CardPhotoCarouselProps {
  photos: string[];
  alt: string;
  unavailableText: string;
  onOpenDetail: () => void;
  eager?: boolean;
  priority?: "high" | "auto" | "low";
  children?: React.ReactNode;
}

export const CardPhotoCarousel: React.FC<CardPhotoCarouselProps> = ({
  photos,
  alt,
  unavailableText,
  onOpenDetail,
  eager = false,
  priority,
  children
}) => {
  const validPhotos = photos.length ? photos : [""];
  const maxDots = Math.min(validPhotos.length, 5);
  const [idx, setIdx] = useState(0);
  const touchRef = useRef<{ x: number; y: number; moved: boolean; locked: "none" | "x" | "y" }>({
    x: 0,
    y: 0,
    moved: false,
    locked: "none"
  });

  const preloadNext = (cur: number) => {
    if (validPhotos.length <= 1) return;
    const nextUrl = validPhotos[(cur + 1) % validPhotos.length];
    const next2Url = validPhotos.length > 2 ? validPhotos[(cur + 2) % validPhotos.length] : undefined;
    if (nextUrl) void preloadPhoto(nextUrl, "high");
    if (next2Url) void preloadPhoto(next2Url, "auto");
  };

  const stepPhoto = (delta: number, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (validPhotos.length <= 1) return;
    const next = (idx + delta + validPhotos.length) % validPhotos.length;
    setIdx(next);
    preloadNext(next);
  };

  return (
    <div
      className="apt-modern-card__media"
      onMouseEnter={() => preloadNext(idx)}
      onClick={() => {
        if (touchRef.current.moved) {
          touchRef.current.moved = false;
          return;
        }
        onOpenDetail();
      }}
      onTouchStart={(e) => {
        preloadNext(idx);
        if (validPhotos.length <= 1 || e.touches.length !== 1) return;
        touchRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          moved: false,
          locked: "none"
        };
      }}
      onTouchMove={(e) => {
        if (validPhotos.length <= 1 || e.touches.length !== 1) return;
        const dx = e.touches[0].clientX - touchRef.current.x;
        const dy = e.touches[0].clientY - touchRef.current.y;
        if (touchRef.current.locked === "none" && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
          touchRef.current.locked = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
        }
        if (touchRef.current.locked === "x") {
          touchRef.current.moved = true;
        }
      }}
      onTouchEnd={(e) => {
        if (validPhotos.length <= 1 || touchRef.current.locked !== "x") return;
        const endX = e.changedTouches[0]?.clientX ?? touchRef.current.x;
        const dx = endX - touchRef.current.x;
        if (dx < -34) stepPhoto(1);
        else if (dx > 34) stepPhoto(-1);
        window.setTimeout(() => {
          touchRef.current.moved = false;
        }, 40);
      }}
    >
      <SmoothPhoto
        src={validPhotos[idx] || validPhotos[0]}
        alt={alt}
        loading={eager ? "eager" : "lazy"}
        fetchPriority={priority}
        keepPrevious={true}
        unavailableText={unavailableText}
        fallbackStyle={{ width: "100%", height: "100%", display: "grid", placeItems: "center" }}
      />

      {/* Subtle Photo Scrim for high-contrast badge legibility */}
      <div className="apt-card-media-scrim" aria-hidden="true" />

      {validPhotos.length > 1 && (
        <>
          <button
            type="button"
            className="apt-card-slide-btn prev"
            aria-label="Previous photo"
            onClick={(e) => stepPhoto(-1, e)}
          >
            ‹
          </button>
          <button
            type="button"
            className="apt-card-slide-btn next"
            aria-label="Next photo"
            onClick={(e) => stepPhoto(1, e)}
          >
            ›
          </button>

          <div className="apt-card-dots" aria-hidden="true">
            {Array.from({ length: maxDots }).map((_, d) => {
              const activeDot = idx >= maxDots ? maxDots - 1 : idx;
              return <span key={d} className={`apt-card-dot ${d === activeDot ? "active" : ""}`} />;
            })}
          </div>

          <span className="apt-card-photo-count">
            {idx + 1}/{validPhotos.length}
          </span>
        </>
      )}

      {children}
    </div>
  );
};

/* ============================================================================
   5. HORIZONTAL SCROLL RAIL (Facebook / YouTube / Airbnb Grade Chip Strip)
   - Soft edge fade gradients ONLY when overflow exists in that direction
   - Auto-appearing subtle glass ‹ / › scroll buttons (instant desktop + mobile UX)
   - Native 60fps touch swipe + mouse click-and-drag scrolling (suppressing stray clicks)
   ============================================================================ */
export interface HorizontalScrollRailProps {
  children: React.ReactNode;
  className?: string;
  trackClassName?: string;
  tone?: "light" | "dark";
  role?: string;
  ariaLabel?: string;
}

export const HorizontalScrollRail: React.FC<HorizontalScrollRailProps> = ({
  children,
  className = "",
  trackClassName = "",
  tone = "light",
  role,
  ariaLabel
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);
  const dragRef = useRef<{ down: boolean; startX: number; scrollLeft: number; dragged: boolean }>({
    down: false,
    startX: 0,
    scrollLeft: 0,
    dragged: false
  });

  const updateScrollBounds = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanLeft(el.scrollLeft > 4);
    setCanRight(maxScroll - el.scrollLeft > 4);
  }, []);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    updateScrollBounds();
    const t = window.setTimeout(updateScrollBounds, 180);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateScrollBounds) : null;
    ro?.observe(el);
    window.addEventListener("resize", updateScrollBounds);
    return () => {
      window.clearTimeout(t);
      ro?.disconnect();
      window.removeEventListener("resize", updateScrollBounds);
    };
  }, [updateScrollBounds, children]);

  const nudge = (dir: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    const step = Math.max(160, Math.round(el.clientWidth * 0.65));
    el.scrollBy({ left: dir * step, behavior: "smooth" });
  };

  return (
    <div
      className={`kin-hscroll-rail kin-hscroll-rail--${tone} ${canLeft ? "can-left" : ""} ${canRight ? "can-right" : ""} ${className}`.trim()}
    >
      {canLeft && (
        <button
          type="button"
          className="kin-hscroll-btn prev"
          aria-label="Scroll left"
          onClick={() => nudge(-1)}
        >
          ‹
        </button>
      )}
      <div
        ref={trackRef}
        role={role}
        aria-label={ariaLabel}
        className={`kin-hscroll-track ${trackClassName}`.trim()}
        onScroll={updateScrollBounds}
        onMouseDown={(e) => {
          if (e.button !== 0 || !trackRef.current) return;
          dragRef.current = {
            down: true,
            startX: e.clientX,
            scrollLeft: trackRef.current.scrollLeft,
            dragged: false
          };
        }}
        onMouseMove={(e) => {
          if (!dragRef.current.down || !trackRef.current) return;
          const dx = e.clientX - dragRef.current.startX;
          if (Math.abs(dx) > 6) {
            dragRef.current.dragged = true;
            trackRef.current.scrollLeft = dragRef.current.scrollLeft - dx;
          }
        }}
        onMouseUp={() => {
          const wasDragged = dragRef.current.dragged;
          dragRef.current.down = false;
          if (wasDragged) {
            window.setTimeout(() => {
              dragRef.current.dragged = false;
            }, 40);
          }
        }}
        onMouseLeave={() => {
          dragRef.current.down = false;
          dragRef.current.dragged = false;
        }}
        onClickCapture={(e) => {
          if (dragRef.current.dragged) {
            e.preventDefault();
            e.stopPropagation();
            dragRef.current.dragged = false;
          }
        }}
      >
        {children}
      </div>
      {canRight && (
        <button
          type="button"
          className="kin-hscroll-btn next"
          aria-label="Scroll right"
          onClick={() => nudge(1)}
        >
          ›
        </button>
      )}
    </div>
  );
};

/* ============================================================================
   7. ARCHITECTURAL PAGINATION BAR (Mobile-First, Smart Ellipsis, 6 Languages)
   ============================================================================ */
export interface PaginationBarProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  summaryLabel: string;
  prevLabel: string;
  nextLabel: string;
  ariaLabel?: string;
  extraAction?: React.ReactNode;
  className?: string;
}

function buildPaginationTokens(current: number, total: number): Array<number | "ellipsis-left" | "ellipsis-right"> {
  if (total <= 5) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  if (current <= 3) {
    return [1, 2, 3, 4, "ellipsis-right", total];
  }
  if (current >= total - 2) {
    return [1, "ellipsis-left", total - 3, total - 2, total - 1, total];
  }
  return [1, "ellipsis-left", current - 1, current, current + 1, "ellipsis-right", total];
}

export const PaginationBar: React.FC<PaginationBarProps> = ({
  currentPage,
  totalItems,
  pageSize,
  onPageChange,
  summaryLabel,
  prevLabel,
  nextLabel,
  ariaLabel = "Pagination",
  extraAction,
  className = ""
}) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / Math.max(1, pageSize)));
  if (totalPages <= 1 && !extraAction) return null;

  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const tokens = buildPaginationTokens(safePage, totalPages);
  const shownUpTo = Math.min(totalItems, safePage * Math.max(1, pageSize));
  const progressPct = totalItems > 0 ? Math.max(8, Math.min(100, Math.round((shownUpTo / totalItems) * 100))) : 0;

  return (
    <nav className={`kin-pagination-wrap ${className}`.trim()} aria-label={ariaLabel}>
      {totalPages > 1 && (
        <div className="kin-pagination-controls" role="group" aria-label={ariaLabel}>
          <button
            type="button"
            className="kin-page-btn kin-page-btn--nav"
            disabled={safePage <= 1}
            aria-label={prevLabel}
            onClick={() => onPageChange(safePage - 1)}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>

          <div className="kin-pagination-numbers">
            {tokens.map((tok) =>
              typeof tok === "string" ? (
                <span key={tok} className="kin-page-ellipsis" aria-hidden="true">
                  ···
                </span>
              ) : (
                <button
                  key={tok}
                  type="button"
                  className={`kin-page-btn ${tok === safePage ? "is-active" : ""}`}
                  aria-current={tok === safePage ? "page" : undefined}
                  aria-label={`Page ${tok}`}
                  onClick={() => {
                    if (tok !== safePage) onPageChange(tok);
                  }}
                >
                  {tok}
                </button>
              )
            )}
          </div>

          <button
            type="button"
            className="kin-page-btn kin-page-btn--nav"
            disabled={safePage >= totalPages}
            aria-label={nextLabel}
            onClick={() => onPageChange(safePage + 1)}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </div>
      )}

      {totalPages > 1 && (
        <div className="kin-pagination-progress-stack">
          <div className="kin-pagination-track" aria-hidden="true">
            <span className="kin-pagination-track__fill" style={{ width: `${progressPct}%` }} />
          </div>
          <div className="kin-pagination-meta">{summaryLabel}</div>
        </div>
      )}

      {extraAction && <div className="kin-pagination-extra">{extraAction}</div>}
    </nav>
  );
};
