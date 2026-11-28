/**
 * 7M-I.1: los emojis de E11 se renderizan como iconos SVG inline (el entorno de
 * captura no tiene fuente de emoji y aparecen como cuadrados). El texto literal
 * se conserva; sólo se sustituye el glifo decorativo por su icono vectorial.
 */
export const PERS_ICON_KEYS: Record<string, string> = {
  '🤝': 'hand',
  '💬': 'chat',
  '🛠️': 'wrench',
  '🎨': 'palette',
  '🧑‍🎨': 'person',
  '⏸': 'pause',
  '▶': 'play',
};

/** Devuelve [emoji, resto] separando el pictograma inicial. */
export function splitIcon(text: string): [string, string] {
  const m = text.match(/^(\p{Extended_Pictographic}(?:[\u200d\uFE0F]\p{Extended_Pictographic})*\uFE0F?)\s*(.*)$/u);
  if (!m) return ['', text];
  return [m[1] ?? '', m[2] ?? ''];
}

export function iconKey(emoji: string): string {
  return PERS_ICON_KEYS[emoji] ?? 'dot';
}

/** Texto sin el emoji inicial (para nodos de texto plano). */
export function stripIcon(text: string): string {
  return splitIcon(text)[1];
}
