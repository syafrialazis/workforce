import { requireRole } from '@/lib/auth/authorization';
import { TemplateEditor } from '../_components/template-editor';
export default async function Page() {
  await requireRole(['ADMIN']);
  return <TemplateEditor initial={null} />;
}
