import { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';

interface BarcodeSvgProps {
  value: string;
  height?: number;
  className?: string;
}

export function BarcodeSvg({ value, height = 44, className = '' }: BarcodeSvgProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!svgRef.current || !value) return;
    try {
      JsBarcode(svgRef.current, value, {
        format: 'CODE128',
        width: 1.35,
        height,
        displayValue: false,
        margin: 0,
        background: 'transparent',
        lineColor: '#000000',
      });
    } catch {
      // Gracefully ignore invalid barcode values during editing
    }
  }, [value, height]);

  return <svg ref={svgRef} className={`w-full max-w-full ${className}`} aria-label={`Código de barras ${value}`} />;
}
