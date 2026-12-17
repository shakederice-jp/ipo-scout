-- 2026/12/17新設: 重要な新情報による「分析の自動書き直し」の待ち行列・履歴。
-- Supabase(日本版)の SQL Editor に貼って Run してください。
create table if not exists public.analysis_rewrite_log (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.ipo_companies(id) on delete cascade,
  status text not null default 'pending',   -- pending(待ち) / running(実行中) / done(完了) / failed(失敗)
  attempts int not null default 0,
  trigger_news jsonb not null default '[]'::jsonb,  -- きっかけになった新情報(日付・見出し・出典)
  before_data jsonb,                            -- 書き直す前の分析(元に戻すため)
  after_summary jsonb,                       -- 書き直した後の要点(報告メール用)
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  reported_at timestamptz,                   -- 金曜夕方の報告メールに載せた日時
  restored_at timestamptz                    -- 元に戻した日時
);
create index if not exists analysis_rewrite_log_status_idx on public.analysis_rewrite_log (status, created_at);
create index if not exists analysis_rewrite_log_company_idx on public.analysis_rewrite_log (company_id, created_at desc);
alter table public.analysis_rewrite_log enable row level security;
grant select, insert, update, delete on public.analysis_rewrite_log to service_role;
