import PizZip from 'pizzip';

// Ao fechar o iframe, o CODE pode reenviar o mesmo DOCX com a data de
// modificação e as estatísticas de paginação recalculadas. O arquivo ZIP
// também recebe novas datas internas. Nenhuma parte editável é descartada.
function comparablePart(path: string, part: PizZip.ZipObject): Buffer {
  if (path === 'docProps/core.xml')
    return Buffer.from(
      part
        .asText()
        .replace(
          /(<dcterms:modified\b[^>]*>)[^<]*(<\/dcterms:modified>)/g,
          '$1$2',
        ),
    );
  if (path === 'docProps/app.xml')
    return Buffer.from(
      part
        .asText()
        .replace(
          /<(Pages|Words|Characters|CharactersWithSpaces|Lines|Paragraphs|TotalTime)>\d+<\/\1>/g,
          '<$1/>',
        ),
    );
  return part.asNodeBuffer();
}

export function sameExitContent(previous: Buffer, incoming: Buffer): boolean {
  if (previous.equals(incoming)) return true;
  try {
    const a = new PizZip(previous);
    const b = new PizZip(incoming);
    if (!a.file('word/document.xml') || !b.file('word/document.xml'))
      return false;
    const parts = (zip: PizZip) =>
      Object.keys(zip.files).filter((key) => !zip.files[key]!.dir);
    const names = parts(a);
    return (
      names.length === parts(b).length &&
      names.every((name) => {
        const current = b.file(name);
        return (
          !!current &&
          comparablePart(name, a.files[name]!).equals(
            comparablePart(name, current),
          )
        );
      })
    );
  } catch {
    // Na dúvida, seguir pelo salvamento regular e sua proteção de concorrência.
    return false;
  }
}
