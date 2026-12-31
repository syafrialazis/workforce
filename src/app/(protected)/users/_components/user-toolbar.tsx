import {
  Choice,
  TableSearch,
  ClearFilters,
  ColumnVisibility,
} from '@/components/ui/table-controls';
import { columns, roleLabels, type Filters } from '@/lib/users/validation';

type Props = {
  filters: Filters;
  change: (patch: Partial<Filters>) => void;
  hidden: string[];
  setHidden: (fields: string[]) => void;
  clear: () => void;
};
export function UserToolbar({ filters, change, hidden, setHidden, clear }: Props) {
  return (
    <div className="flex flex-wrap items-center gap-2 p-4">
      <TableSearch
        label="Search users"
        placeholder="Search users…"
        value={filters.search}
        maxLength={254}
        change={(search) => change({ search })}
      />
      <Choice
        label="Filter by role"
        value={filters.role}
        options={{ all: 'All roles', ...roleLabels }}
        change={(role) => change({ role: role as Filters['role'] })}
      />
      <Choice
        label="Filter by status"
        value={filters.status}
        options={{ all: 'All statuses', active: 'Active', inactive: 'Inactive' }}
        change={(status) => change({ status: status as Filters['status'] })}
      />
      <ColumnVisibility columns={columns} required="name" hidden={hidden} setHidden={setHidden} />
      {(filters.search || filters.role !== 'all' || filters.status !== 'all') && (
        <ClearFilters clear={clear} />
      )}
    </div>
  );
}
