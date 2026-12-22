/** Hands a file to the person, however this place allows it. */
type Host = { use?: (name: string) => Promise<{ save?: (f: { filename: string; data: string }) => Promise<unknown> }> };

export async function saveFile(name: string, data: string, type = 'text/calendar'): Promise<boolean> {
  const host = (window as unknown as { claude?: Host }).claude;
  if (host?.use) {
    try {
      const d = await host.use('downloads');
      if (d?.save) {
        await d.save({ filename: name, data });
        return true;
      }
    } catch {
      return false;
    }
  }
  const file = new File([data], name, { type });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return false;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 20_000);
  return true;
}
