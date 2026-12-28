/** Só os caminhos emitidos pelo editor, inclusive a versão anterior ao WOPI versionado. */
export function isReportWord(id: string, path: unknown): path is string {
  if (
    !/^[\w-]+$/.test(id) ||
    typeof path !== 'string' ||
    !path.startsWith(id + '/')
  )
    return false;
  return /^working(?:\/[\w-]+)?\.docx$/.test(path.slice(id.length + 1));
}
