import { LiquidMetal } from '@paper-design/shaders-react'
import { useReducedMotion } from 'motion/react'

/** The logo (mark + "decide", public/decide-logo.svg) in liquid metal, for the header.
 * Shader: Paper's Liquid Metal (@paper-design/shaders-react, Apache-2.0). Tuned for the light page: a darker tint
 * keeps the bright metal from fading into the background, and a faint outline traces the shape. */
export function LiquidLogo({ height = 26 }: { height?: number }) {
  const reduce = useReducedMotion()
  // the SVG is 866 × 268
  const width = Math.round((height * 866) / 268)
  return (
    <span
      role="img"
      aria-label="decide"
      className="block"
      style={{ width, height, filter: 'drop-shadow(0 0 0.5px rgba(20,18,40,.55)) drop-shadow(0 1px 1px rgba(20,18,40,.15))' }}
    >
      <LiquidMetal
        image="/decide-logo.svg"
        width={width}
        height={height}
        fit="contain"
        scale={1}
        colorBack="#00000000"
        colorTint="#6f6d86"
        repetition={1.6}
        softness={0.08}
        shiftRed={0.12}
        shiftBlue={0.12}
        distortion={0.05}
        contour={0.5}
        angle={90}
        speed={reduce ? 0 : 0.6}
        minPixelRatio={2}
        maxPixelCount={400 * 120 * 4}
      />
    </span>
  )
}
