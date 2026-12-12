const stageOrder = `evaluated_count >= in_scope_count AND in_scope_count >= returned_count
      AND returned_count >= document_hit_count AND document_hit_count >= hit_count`

// Upgrade the shared derived table once, inside the store's startup transaction.
// The differences between consecutive stages recover the old disjoint counts exactly.
export async function upgradeStats(client, stats) {
  const { fields } = await client.query(`SELECT * FROM ${stats} LIMIT 0`)
  if (!fields.some(field => field.name === 'out_of_scope_count')) return
  await client.query(`
    ALTER TABLE ${stats} ADD COLUMN in_scope_count integer, ADD COLUMN returned_count integer,
      ADD COLUMN document_hit_count integer;
    UPDATE ${stats} SET in_scope_count = evaluated_count - out_of_scope_count,
      returned_count = evaluated_count - out_of_scope_count - empty_result_count,
      document_hit_count = hit_count + missing_text_count;
    ALTER TABLE ${stats} ALTER COLUMN in_scope_count SET NOT NULL, ALTER COLUMN returned_count SET NOT NULL,
      ALTER COLUMN document_hit_count SET NOT NULL, ADD CHECK (${stageOrder}),
      DROP COLUMN out_of_scope_count, DROP COLUMN empty_result_count,
      DROP COLUMN missing_document_count, DROP COLUMN missing_text_count;
  `)
}

// Additive and idempotent for existing profiles and newly initialized stores.
export async function upgradeSelection(client, { runs, results }) {
  await client.query(`
    ALTER TABLE ${runs} ADD COLUMN IF NOT EXISTS selection_mode text NOT NULL DEFAULT 'full',
      ADD COLUMN IF NOT EXISTS sample_size integer, ADD COLUMN IF NOT EXISTS eligible_count integer,
      ADD COLUMN IF NOT EXISTS sample_seed uuid, ADD COLUMN IF NOT EXISTS source_run_id uuid,
      ADD COLUMN IF NOT EXISTS targeted boolean NOT NULL DEFAULT false;
    ALTER TABLE ${results} ADD COLUMN IF NOT EXISTS source_generation text;
    CREATE INDEX IF NOT EXISTS rag_eval_results_revision ON ${results}(scope,question_id,question_revision,run_id)
      WHERE status='success';
  `)
}

// All physical names come from the host persistence service, never from a request.
export function schema({ questions, runs, libraries, results, hits, stats }) {
  return `
    CREATE TABLE IF NOT EXISTS ${questions} (
      scope text NOT NULL, id uuid NOT NULL, owner_id text NOT NULL,
      query text NOT NULL CHECK (length(query) BETWEEN 1 AND 1000),
      expected_library_id uuid NOT NULL, expected_document_id uuid NOT NULL,
      expected_text text NOT NULL CHECK (length(expected_text) BETWEEN 1 AND 16000),
      revision uuid NOT NULL, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
      PRIMARY KEY(scope,id)
    );
    CREATE INDEX IF NOT EXISTS rag_eval_questions_list ON ${questions}(scope,owner_id,created_at DESC,id);
    CREATE INDEX IF NOT EXISTS rag_eval_questions_library ON ${questions}(scope,owner_id,expected_library_id);
    CREATE TABLE IF NOT EXISTS ${runs} (
      scope text NOT NULL, id uuid NOT NULL, owner_id text NOT NULL,
      scope_mode text NOT NULL CHECK (scope_mode IN ('enabled','selected')),
      retrieval_mode text NOT NULL CHECK (retrieval_mode IN ('hybrid','vector','text')),
      top_k smallint NOT NULL CHECK (top_k BETWEEN 1 AND 50),
      config_revision text, config_snapshot jsonb NOT NULL,
      status text NOT NULL CHECK (status IN ('running','completed','partial','failed','cancelled','interrupted','changed')),
      stop_code text, started_at timestamptz NOT NULL, finished_at timestamptz,
      PRIMARY KEY(scope,id)
    );
    CREATE INDEX IF NOT EXISTS rag_eval_runs_list ON ${runs}(scope,owner_id,started_at DESC,id);
    CREATE UNIQUE INDEX IF NOT EXISTS rag_eval_one_active ON ${runs}(scope,owner_id) WHERE status='running';
    CREATE TABLE IF NOT EXISTS ${libraries} (
      scope text NOT NULL, run_id uuid NOT NULL, library_id uuid NOT NULL, position integer NOT NULL CHECK(position>0),
      PRIMARY KEY(scope,run_id,library_id), UNIQUE(scope,run_id,position),
      FOREIGN KEY(scope,run_id) REFERENCES ${runs}(scope,id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS rag_eval_library_runs ON ${libraries}(scope,library_id,run_id);
    CREATE TABLE IF NOT EXISTS ${results} (
      scope text NOT NULL, run_id uuid NOT NULL, question_no integer NOT NULL CHECK(question_no>0),
      question_id uuid, question_revision uuid, query text NOT NULL,
      expected_library_id uuid NOT NULL, expected_document_id uuid NOT NULL, expected_text text NOT NULL,
      request_id uuid, status text NOT NULL CHECK(status IN ('pending','running','success','error','skipped')),
      first_hit_rank smallint CHECK (first_hit_rank IS NULL OR first_hit_rank BETWEEN 1 AND 50 AND status='success'),
      match_source text CHECK (match_source IS NULL OR match_source IN ('chunk','parent') AND first_hit_rank IS NOT NULL),
      duration_ms integer CHECK(duration_ms>=0), degraded_stages text[] NOT NULL DEFAULT '{}',
      error_stage text, error_code text, error_message text,
      CHECK (status<>'success' OR duration_ms IS NOT NULL),
      PRIMARY KEY(scope,run_id,question_no), UNIQUE(scope,run_id,question_id),
      FOREIGN KEY(scope,run_id) REFERENCES ${runs}(scope,id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS rag_eval_results_state ON ${results}(scope,run_id,status,question_no);
    CREATE TABLE IF NOT EXISTS ${hits} (
      scope text NOT NULL, run_id uuid NOT NULL, question_no integer NOT NULL,
      rank_no smallint NOT NULL CHECK(rank_no BETWEEN 1 AND 50),
      library_id uuid NOT NULL, document_id uuid NOT NULL, generation_id uuid,
      chunk_id text NOT NULL, parent_chunk_id text, score double precision, score_kind text,
      PRIMARY KEY(scope,run_id,question_no,rank_no),
      FOREIGN KEY(scope,run_id,question_no) REFERENCES ${results}(scope,run_id,question_no) ON DELETE CASCADE,
      FOREIGN KEY(scope,run_id,library_id) REFERENCES ${libraries}(scope,run_id,library_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS rag_eval_hit_documents ON ${hits}(scope,library_id,document_id);
    CREATE TABLE IF NOT EXISTS ${stats} (
      scope text NOT NULL, run_id uuid NOT NULL, expected_library_id uuid NOT NULL,
      total_count integer NOT NULL CHECK(total_count>0), evaluated_count integer NOT NULL CHECK(evaluated_count>=0),
      error_count integer NOT NULL CHECK(error_count>=0), skipped_count integer NOT NULL CHECK(skipped_count>=0),
      hit_count integer NOT NULL CHECK(hit_count BETWEEN 0 AND evaluated_count),
      first_rank_counts integer[] NOT NULL CHECK(cardinality(first_rank_counts) BETWEEN 1 AND 50 AND 0<=ALL(first_rank_counts)),
      duration_sum_ms bigint NOT NULL CHECK(duration_sum_ms>=0),
      in_scope_count integer NOT NULL, returned_count integer NOT NULL, document_hit_count integer NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK (total_count=evaluated_count+error_count+skipped_count),
      CHECK (${stageOrder}),
      PRIMARY KEY(scope,run_id,expected_library_id),
      FOREIGN KEY(scope,run_id) REFERENCES ${runs}(scope,id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS rag_eval_stats_library ON ${stats}(scope,expected_library_id,run_id);
  `
}
