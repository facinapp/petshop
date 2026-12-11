/** Linha da marca nas páginas públicas. Só aparece no plano grátis. */
export type MarcaPublica = { marca_facin?: boolean; marca_texto?: string };

export function MarcaFacin(props: { marca: MarcaPublica | null; style?: Record<string, string | number> }) {
  if (!props.marca?.marca_facin || !props.marca.marca_texto) return null;
  return (
    <p class="marca-facin" style={props.style}>
      <a href="https://petshop.facin.app" target="_blank" rel="noreferrer">{props.marca.marca_texto}</a>
    </p>
  );
}
