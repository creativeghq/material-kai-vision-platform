export const blobToBase64 = (file: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onerror = () => reject(new Error('Could not read the file'));
  reader.onload = () => {
    const r = String(reader.result ?? '');
    resolve(r.slice(r.indexOf(',') + 1));
  };
  reader.readAsDataURL(file);
});
