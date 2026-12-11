import { PERMISSIONS } from '@zaidentia/shared';
import { z } from 'zod';
import { defineTool } from '../types.js';

export const systemTools = [
  defineTool({
    name: 'srm_whoami',
    title: '내 정보 및 권한',
    description:
      '현재 로그인한 SRM 사용자와 역할/권한을 반환합니다. 사용자가 할 수 있는 업무 범위를 판단할 때 먼저 호출하세요.',
    permission: 'masterdata:read',
    input: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: async (_args, { principal }) => {
      const permissions = [...principal.permissions].map((p) => ({ code: p, label: PERMISSIONS[p] }));
      return {
        text: `${principal.name}(${principal.email}) · 역할: ${principal.roles.join(', ') || '없음'}`,
        data: { name: principal.name, email: principal.email, roles: principal.roles, permissions },
      };
    },
  }),
];
