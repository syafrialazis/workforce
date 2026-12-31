import type { Field } from '@/lib/templates/validation';

export type FileSettings = Extract<Field, { type: 'file' }>;

export const fileAccept = {
  jpeg: 'image/jpeg,.jpg,.jpeg',
  png: 'image/png,.png',
  heic: 'image/heic,.heic',
  pdf: 'application/pdf,.pdf',
};

// Only called after validation has checked that the MIME type and extension agree.
export function isPreviewImage(file: File) {
  return file.type ? file.type.startsWith('image/') : /\.(jpe?g|png|heic)$/i.test(file.name);
}

// Preview feedback only. Browser-provided metadata cannot verify file contents.
export function fileSelectionError(field: FileSettings, file: File, camera: boolean) {
  if (!file.size) return 'The file is empty. Select another file.';
  if (file.size > field.maxSizeBytes)
    return `Select a file no larger than ${field.maxSizeBytes / 1048576} MB.`;

  const dot = file.name.lastIndexOf('.');
  const extension = dot < 0 ? '' : file.name.slice(dot).toLowerCase();
  const mime = file.type.toLowerCase();
  const allowed = field.allowedTypes.filter(
    (type) => !camera || (field.allowCameraCapture && type !== 'pdf'),
  );
  if (!allowed.length) return 'This selection is unavailable for the current file settings.';
  const matches = allowed.some((type) => {
    const [format, ...extensions] = fileAccept[type].split(',');
    return (
      (mime || extension) &&
      (!mime || mime === format) &&
      (!extension || extensions.includes(extension))
    );
  });
  return matches
    ? ''
    : `Select a file in one of the following formats (${allowed.join(', ').toUpperCase()}).`;
}
