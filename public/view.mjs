import { createSourceInbox, visibleItems, title, provider } from './inbox.mjs';

const APP_CARD_MIME = 'application/x-langboard-app-card';

function statusStyle(value, conflict) {
  if (conflict) {
    return { dot: 'bg-orange-400', badge: 'border-orange-500/35 bg-orange-500/15 text-orange-300' };
  }
  const key = String(value || '').toLowerCase();
  if (key === 'success' || key === 'succeeded' || key === 'resolved') {
    return { dot: 'bg-emerald-400', badge: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300' };
  }
  if (key === 'failure' || key === 'failed' || key === 'unresolved') {
    return { dot: 'bg-rose-400', badge: 'border-rose-500/35 bg-rose-500/15 text-rose-300' };
  }
  if (key === 'queued' || key === 'started') {
    return { dot: 'bg-amber-400', badge: 'border-amber-500/35 bg-amber-500/15 text-amber-300' };
  }
  return { dot: 'bg-muted-foreground/60', badge: 'border-border bg-muted/60 text-muted-foreground' };
}

function buildCardDescription(item, statusText, timeBasisText, ko) {
  const lines = [
    ko ? `### Dokploy 배포 관측 요약` : `### Dokploy Deployment Observation`,
    `- **${ko ? '리소스' : 'Resource'}**: \`${item.resource_name || item.external_id}\``,
    `- **${ko ? '상태' : 'Status'}**: ${statusText}`,
    `- **${ko ? '이벤트' : 'Event'}**: \`${item.event_type}\` · \`${item.external_id}\``,
  ];
  if (item.commit_sha) {
    lines.push(`- **${ko ? '커밋' : 'Commit'}**: \`${item.commit_sha}\``);
  }
  if (item.occurred_at) {
    lines.push(`- **${ko ? '시각' : 'Time'}**: ${item.occurred_at} (${timeBasisText})`);
  }
  return lines.join('\n');
}

export function createPanel(widgets, session, { signalSources = [provider] } = {}) {
  const sources = [...new Set(signalSources)].filter(value => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(value));
  if (!sources.length) throw new Error('No declared signal sources');
  const { React, Button, Badge, Input } = widgets;
  const h = React.createElement;
  const ko = session.context.language.startsWith('ko');
  const text = (en, kr) => ko ? kr : en;
  const statusLabel = value => ko ? ({
    success: '성공', succeeded: '성공', failure: '실패', failed: '실패',
    queued: '대기', started: '시작', cancelled: '취소',
    resolved: '해결', unresolved: '미해결', ignored: '무시',
    unknown: '미상', conflict: '근거 충돌',
  }[value] || value) : value;

  function Panel() {
    const [state, setState] = React.useState({ items: [], nextCursor: null, busy: false, error: '', source: sources[0] });
    const [query, setQuery] = React.useState(typeof session.state?.query === 'string' ? session.state.query : '');
    const [outcome, setOutcome] = React.useState(typeof session.state?.outcome === 'string' ? session.state.outcome : '');
    const [source, setSource] = React.useState(sources.includes(session.state?.source) ? session.state.source : sources[0]);
    const inbox = React.useMemo(() => createSourceInbox(session, setState, source), [source]);
    React.useEffect(() => { void inbox.start(); return () => inbox.dispose(); }, [inbox]);

    function filters(nextQuery, nextOutcome) {
      setQuery(nextQuery);
      setOutcome(nextOutcome);
      session.saveState({ query: nextQuery, outcome: nextOutcome, source });
    }

    const current = state.source === source ? state : { items: [], nextCursor: null, busy: true, error: '' };
    const rows = visibleItems(current.items, query, outcome, source);
    const outcomes = [...new Set(current.items.map(item => item.conflict ? 'conflict' : item.outcome || 'unknown'))];

    return h('main', { className: 'flex flex-col gap-3.5 p-3.5 text-foreground' },
      h('header', { className: 'flex items-start justify-between gap-2 border-b border-border/60 pb-3' },
        h('div', { className: 'min-w-0 space-y-0.5' },
          h('h1', { className: 'text-base font-semibold tracking-tight' }, title[ko ? 'ko' : 'en']),
          h('p', { className: 'text-xs text-muted-foreground' },
            text('Drag any deployment card onto a Kanban column to create an app-owned card.', '카드를 옆 칸반 보드 컬럼으로 드래그하면 앱 소유 카드로 바로 생성됩니다.')
          )
        ),
        h(Button, { disabled: current.busy, size: 'sm', variant: 'outline', className: 'shrink-0', onClick: () => void inbox.load() }, text('Refresh', '새로고침'))
      ),

      h('div', { className: 'grid grid-cols-1 gap-2 rounded-xl border border-border/60 bg-muted/25 p-2.5' },
        sources.length > 1 && h('label', { className: 'flex flex-col gap-1 text-[11px] font-medium text-muted-foreground' },
          text('Signal source', '시그널 소스'),
          h('select', {
            value: source,
            className: 'h-8 w-full rounded-lg border border-border/70 bg-background px-2 text-xs text-foreground',
            onChange: e => {
              const next = e.target.value;
              if (!sources.includes(next)) return;
              setSource(next); setOutcome(''); session.saveState({ query, outcome: '', source: next });
            },
          }, ...sources.map(value => h('option', { key: value, value }, value)))
        ),
        h('div', { className: 'grid grid-cols-3 gap-2' },
          h('label', { className: 'col-span-2 flex flex-col gap-1 text-[11px] font-medium text-muted-foreground' },
            text('Search', '검색'),
            h(Input, {
              type: 'search',
              value: query,
              onChange: e => filters(e.target.value, outcome),
              className: 'h-8 w-full text-xs',
              placeholder: text('Resource, ID or commit', '리소스, ID 또는 커밋'),
            })
          ),
          h('label', { className: 'flex flex-col gap-1 text-[11px] font-medium text-muted-foreground' },
            text('Status', '상태'),
            h('select', {
              value: outcome,
              onChange: e => filters(query, e.target.value),
              className: 'h-8 w-full rounded-lg border border-border/70 bg-background px-2 text-xs text-foreground',
            }, h('option', { value: '' }, text('All', '전체')), ...outcomes.map(value => h('option', { key: value, value }, statusLabel(value))))
          )
        )
      ),

      current.busy && h('p', { role: 'status', className: 'rounded-xl border border-border/60 bg-card/40 px-3 py-2.5 text-xs text-muted-foreground' }, text('Loading…', '불러오는 중…')),
      current.error && h('p', { role: 'alert', className: 'rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive' }, text('Read failed: ', '조회 실패: ') + current.error),
      !current.busy && !rows.length && h('p', { role: 'status', className: 'rounded-xl border border-dashed border-border/70 bg-card/30 px-4 py-8 text-center text-xs text-muted-foreground' }, text('No matching inbox records.', '일치하는 수신함 기록이 없습니다.')),

      h('ul', { className: 'flex flex-col gap-2.5' }, ...rows.map((item, index) => {
        const tone = statusStyle(item.outcome, item.conflict);
        const statusText = item.conflict ? text('Conflicting evidence', '근거 충돌') : statusLabel(item.outcome) || text('Unknown', '미상');
        const timeBasisText = item.time_basis === 'observation' ? text('Observed', '관측') : text('Occurred', '발생');
        const cardTitle = `${item.resource_name || item.external_id} · ${statusText}`;
        const cardDescription = buildCardDescription(item, statusText, timeBasisText, ko);

        return h('li', {
          key: item.signal_uid || [item.external_id, item.commit_sha, index].join(':'),
          draggable: true,
          title: text('Drag to Kanban board to create an app-owned card', '칸반 보드로 드래그하여 앱 소유 카드로 생성'),
          onDragStart: e => {
            if (!e.dataTransfer) return;
            e.dataTransfer.effectAllowed = 'copy';
            e.dataTransfer.setData(APP_CARD_MIME, JSON.stringify({
              app_key: session.context?.app_key || 'dokploy',
              title: cardTitle,
              description: cardDescription,
            }));
            e.dataTransfer.setData('text/plain', cardTitle);
          },
          className: 'group relative flex cursor-grab flex-col gap-2.5 rounded-xl border border-border/70 bg-card/85 p-3.5 shadow-sm transition-all hover:border-primary/50 hover:bg-card active:cursor-grabbing',
        },
          h('div', { className: 'flex items-start justify-between gap-2' },
            h('div', { className: 'flex min-w-0 items-center gap-2' },
              h('span', { className: 'select-none text-xs leading-none text-muted-foreground/60 group-hover:text-muted-foreground', 'aria-hidden': 'true' }, '⋮⋮'),
              h('span', { className: `size-2 shrink-0 rounded-full ${tone.dot}`, 'aria-hidden': 'true' }),
              h('strong', { className: 'truncate text-sm font-semibold text-foreground' }, item.resource_name || item.external_id)
            ),
            h(Badge, { variant: 'secondary', className: `shrink-0 border px-2 py-0.5 text-[11px] font-medium ${tone.badge}` }, statusText)
          ),
          h('div', { className: 'flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground' },
            h('span', { className: 'rounded-md border border-border/60 bg-muted/50 px-1.5 py-0.5 font-medium text-foreground/80' }, item.event_type),
            h('span', { className: 'truncate font-mono text-[11px]' }, `#${item.external_id}`),
            item.commit_sha && h('code', { className: 'rounded-md bg-muted/70 px-1.5 py-0.5 font-mono text-[11px] text-foreground/85' }, String(item.commit_sha).slice(0, 10))
          ),
          h('div', { className: 'flex items-center justify-between gap-2 border-t border-border/40 pt-2 text-[11px] text-muted-foreground' },
            h('span', { className: 'truncate' }, `${String(item.occurred_at ?? '')} · ${timeBasisText}`),
            h('span', { className: 'shrink-0 text-[10px] font-medium text-primary/80 opacity-0 transition-opacity group-hover:opacity-100' }, text('Drag to board →', '보드로 드래그 →'))
          )
        );
      })),

      current.nextCursor && h(Button, { disabled: current.busy, variant: 'outline', size: 'sm', onClick: () => void inbox.load(true) }, text('Load more', '더 보기'))
    );
  }
  return Panel;
}
