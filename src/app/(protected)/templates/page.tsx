import { listTemplates } from '@/lib/templates/queries';
import { applicationTimeZone } from '@/lib/operational-settings';
import { TemplateTable } from './_components/template-table';
export const metadata = { title: 'Work Order Templates | Workforce Management' };
export default async function Page() {
  return <TemplateTable initial={await listTemplates()} zone={applicationTimeZone()} />;
}
