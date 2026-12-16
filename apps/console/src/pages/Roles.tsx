import { t, tx } from '@zaidentia/shared/i18n';
import { useLoad } from '@zaidentia/ui';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { errorText } from '../App';
import { api, type Role } from '../api';
import { AppDialog, Mono, Notice, PageHeader } from '../components/app';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { DialogFooter } from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { Field, Label } from '../components/ui/label';
import { Checkbox } from '../components/ui/misc';
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';

interface Perm {
  code: string;
  label: string;
}

export function RolesPage() {
  const roles = useLoad(() => api.get<Role[]>('/roles'));
  const perms = useLoad(() => api.get<Perm[]>('/permissions'));
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  return (
    <>
      <PageHeader
        title={t`역할·권한`}
        description={t`역할에 권한을 묶어 사용자에게 부여합니다. MCP 도구 노출도 이 권한으로 결정됩니다.`}
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus />
            {t`역할 추가`}
          </Button>
        }
      />
      {roles.error && <Notice tone="error">{roles.error}</Notice>}
      <Card className="py-2">
        <CardContent className="px-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t`역할`}</TableHead>
                <TableHead>{t`설명`}</TableHead>
                <TableHead className="text-right">{t`권한 수`}</TableHead>
                <TableHead className="text-right">{t`사용자`}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody className="tabular">
              {roles.data && !roles.data.length && <TableEmpty colSpan={5}>{t`역할이 없습니다.`}</TableEmpty>}
              {roles.data?.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{r.name}</span>
                      {r.isSystem && <Badge variant="info">{t`기본`}</Badge>}
                    </div>
                    <Mono className="text-muted-foreground">{r.code}</Mono>
                  </TableCell>
                  <TableCell className="text-muted-foreground max-w-[480px] text-sm whitespace-normal">
                    {r.description}
                  </TableCell>
                  <TableCell className="text-right">{r.permissions.length}</TableCell>
                  <TableCell className="text-right">{r.userCount}</TableCell>
                  <TableCell className="text-right">
                    <Button variant="outline" size="xs" onClick={() => setEditing(r)}>{t`편집`}</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {editing && perms.data && (
        <RoleDialog
          role={editing === 'new' ? null : editing}
          perms={perms.data}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void roles.reload();
          }}
        />
      )}
    </>
  );
}

function RoleDialog({
  role,
  perms,
  onClose,
  onSaved,
}: {
  role: Role | null;
  perms: Perm[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [code, setCode] = useState(role?.code ?? '');
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [selected, setSelected] = useState(new Set(role?.permissions ?? []));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const groups = [...new Set(perms.map((p) => p.code.split(':')[0]!))];

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body = { name, description: description || undefined, permissions: [...selected] };
      if (role) await api.patch(`/roles/${role.id}`, body);
      else await api.post('/roles', { ...body, code });
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppDialog
      title={role ? t`역할 편집 · ${role.name}` : t`역할 추가`}
      onClose={onClose}
      className="sm:max-w-2xl"
    >
      <div className="grid gap-4">
        {error && (
          <Notice tone="error" className="mb-0">
            {error}
          </Notice>
        )}
        {role?.isSystem && (
          <Notice
            tone="info"
            className="mb-0"
          >{t`기본 역할입니다. 권한을 바꾸면 이 역할을 가진 모든 사용자에게 즉시 적용됩니다.`}</Notice>
        )}
        {!role && (
          <Field label={t`코드`} htmlFor="role-code">
            <Input
              id="role-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder={t`예: sourcing_lead`}
            />
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t`이름`} htmlFor="role-name">
            <Input id="role-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t`설명`} htmlFor="role-desc">
            <Input id="role-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
        </div>
        <div className="grid gap-3">
          <div className="text-muted-foreground text-xs font-medium">{t`권한 (${selected.size})`}</div>
          {groups.map((g) => (
            <fieldset key={g} className="rounded-lg border p-3">
              <legend className="px-1 font-mono text-xs">{g}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {perms
                  .filter((p) => p.code.startsWith(`${g}:`))
                  .map((p) => {
                    const id = `perm-${p.code}`;
                    return (
                      <div key={p.code} className="flex items-center gap-2" title={p.code}>
                        <Checkbox
                          id={id}
                          checked={selected.has(p.code)}
                          onCheckedChange={(v) => {
                            const next = new Set(selected);
                            if (v === true) next.add(p.code);
                            else next.delete(p.code);
                            setSelected(next);
                          }}
                        />
                        <Label htmlFor={id} className="font-normal">
                          {p.label}
                        </Label>
                      </div>
                    );
                  })}
              </div>
            </fieldset>
          ))}
        </div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{tx('verb')`취소`}</Button>
        <Button disabled={busy || !name || (!role && !code)} onClick={() => void save()}>{t`저장`}</Button>
      </DialogFooter>
    </AppDialog>
  );
}
