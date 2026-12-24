/**
 * 动效偏好与数值工具（独立 H5 演示与 uni-app 共用）
 */

export function prefersReducedMotion() {
  try {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return !!window.matchMedia('(prefers-reduced-motion: reduce)').matches
    }
  } catch (e) { /* 忽略 */ }
  return false
}

export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v
}
