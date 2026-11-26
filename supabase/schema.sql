-- 新規構築用完全スキーマ: number-picker（マルチクリニック順番待ちシステム）

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. システム管理者テーブル
CREATE TABLE IF NOT EXISTS public.admin_users (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_users_self_select" ON public.admin_users;
CREATE POLICY "admin_users_self_select"
  ON public.admin_users
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()
  );
$$;

-- 2. クリニックテーブル
CREATE TABLE IF NOT EXISTS public.clinics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  current_session_id integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.clinics ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "clinics_admin_all" ON public.clinics;
CREATE POLICY "clinics_admin_all"
  ON public.clinics
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 3. 公開キュー状態テーブル（患者様画面・Realtime通知用）
CREATE TABLE IF NOT EXISTS public.clinic_queue_state (
  clinic_id uuid PRIMARY KEY REFERENCES public.clinics(id) ON DELETE CASCADE,
  slug text NOT NULL UNIQUE,
  clinic_name text NOT NULL,
  session_id integer NOT NULL DEFAULT 1,
  current_number integer,
  waiting_count integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.clinic_queue_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "clinic_queue_state_public_select" ON public.clinic_queue_state;
CREATE POLICY "clinic_queue_state_public_select"
  ON public.clinic_queue_state
  FOR SELECT
  TO anon, authenticated
  USING (true);

-- clinics 作成・更新時に clinic_queue_state を同期
CREATE OR REPLACE FUNCTION public.sync_clinic_to_queue_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.clinic_queue_state (clinic_id, slug, clinic_name, session_id)
  VALUES (NEW.id, NEW.slug, NEW.name, NEW.current_session_id)
  ON CONFLICT (clinic_id) DO UPDATE
  SET
    slug = EXCLUDED.slug,
    clinic_name = EXCLUDED.clinic_name,
    session_id = EXCLUDED.session_id,
    updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_clinic_to_queue_state ON public.clinics;
CREATE TRIGGER trg_sync_clinic_to_queue_state
  AFTER INSERT OR UPDATE ON public.clinics
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_clinic_to_queue_state();

-- 4. 受付チケットテーブル
CREATE TABLE IF NOT EXISTS public.tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  session_id integer NOT NULL,
  ticket_number integer NOT NULL,
  passcode text NOT NULL,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'calling', 'done', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  called_at timestamptz,
  completed_at timestamptz,
  UNIQUE (clinic_id, session_id, ticket_number)
);

ALTER TABLE public.tickets ENABLE ROW LEVEL SECURITY;

-- tickets 変更時に clinic_queue_state を自動更新
CREATE OR REPLACE FUNCTION public.sync_tickets_to_queue_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic_id uuid := COALESCE(NEW.clinic_id, OLD.clinic_id);
  v_session_id integer;
  v_current_number integer;
  v_waiting_count integer;
BEGIN
  SELECT current_session_id INTO v_session_id
  FROM public.clinics
  WHERE id = v_clinic_id;

  IF v_session_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT MAX(ticket_number) INTO v_current_number
  FROM public.tickets
  WHERE clinic_id = v_clinic_id
    AND session_id = v_session_id
    AND status = 'calling';

  SELECT COUNT(*)::integer INTO v_waiting_count
  FROM public.tickets
  WHERE clinic_id = v_clinic_id
    AND session_id = v_session_id
    AND status = 'waiting';

  UPDATE public.clinic_queue_state
  SET
    session_id = v_session_id,
    current_number = v_current_number,
    waiting_count = v_waiting_count,
    updated_at = now()
  WHERE clinic_id = v_clinic_id;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_tickets_to_queue_state ON public.tickets;
CREATE TRIGGER trg_sync_tickets_to_queue_state
  AFTER INSERT OR UPDATE OR DELETE ON public.tickets
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_tickets_to_queue_state();

-- 5. 患者様向け照合 RPC
CREATE OR REPLACE FUNCTION public.verify_ticket(
  p_slug text,
  p_ticket_number integer,
  p_passcode text
)
RETURNS TABLE (
  clinic_id uuid,
  clinic_name text,
  slug text,
  session_id integer,
  ticket_number integer,
  status text,
  ahead_count integer,
  current_number integer,
  waiting_count integer,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic public.clinics%ROWTYPE;
  v_ticket public.tickets%ROWTYPE;
  v_state public.clinic_queue_state%ROWTYPE;
  v_ahead integer;
BEGIN
  SELECT * INTO v_clinic
  FROM public.clinics
  WHERE clinics.slug = lower(trim(p_slug));

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT * INTO v_ticket
  FROM public.tickets t
  WHERE t.clinic_id = v_clinic.id
    AND t.session_id = v_clinic.current_session_id
    AND t.ticket_number = p_ticket_number
    AND t.passcode = trim(p_passcode);

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT * INTO v_state
  FROM public.clinic_queue_state qs
  WHERE qs.clinic_id = v_clinic.id;

  SELECT COUNT(*)::integer INTO v_ahead
  FROM public.tickets t
  WHERE t.clinic_id = v_clinic.id
    AND t.session_id = v_clinic.current_session_id
    AND t.status = 'waiting'
    AND t.ticket_number < v_ticket.ticket_number;

  RETURN QUERY SELECT
    v_clinic.id,
    v_clinic.name,
    v_clinic.slug,
    v_clinic.current_session_id,
    v_ticket.ticket_number,
    v_ticket.status,
    v_ahead,
    v_state.current_number,
    v_state.waiting_count,
    COALESCE(v_state.updated_at, now());
END;
$$;

-- 6. クリニック別スタッフアカウント & セッション
CREATE TABLE IF NOT EXISTS public.clinic_staff (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  login_id text NOT NULL,
  display_name text NOT NULL DEFAULT '',
  password_hash text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (clinic_id, login_id)
);

ALTER TABLE public.clinic_staff ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.clinic_staff_sessions (
  token text PRIMARY KEY,
  staff_id uuid NOT NULL REFERENCES public.clinic_staff(id) ON DELETE CASCADE,
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.clinic_staff_sessions ENABLE ROW LEVEL SECURITY;

-- 7. 管理者用スタッフ管理 RPC
CREATE OR REPLACE FUNCTION public.admin_list_clinic_staff(p_clinic_id uuid)
RETURNS TABLE (
  id uuid,
  clinic_id uuid,
  login_id text,
  display_name text,
  is_active boolean,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION '管理者権限が必要です';
  END IF;

  RETURN QUERY
  SELECT cs.id, cs.clinic_id, cs.login_id, cs.display_name, cs.is_active, cs.created_at
  FROM public.clinic_staff cs
  WHERE cs.clinic_id = p_clinic_id
  ORDER BY cs.created_at ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_create_clinic_staff(
  p_clinic_id uuid,
  p_login_id text,
  p_display_name text,
  p_password text
)
RETURNS TABLE (
  id uuid,
  clinic_id uuid,
  login_id text,
  display_name text,
  is_active boolean,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_login_id text := lower(trim(p_login_id));
  v_display_name text := trim(coalesce(p_display_name, ''));
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION '管理者権限が必要です';
  END IF;

  IF v_login_id = '' THEN
    RAISE EXCEPTION 'ログインIDを入力してください';
  END IF;

  IF length(p_password) < 6 THEN
    RAISE EXCEPTION 'パスワードは6文字以上で入力してください';
  END IF;

  IF v_display_name = '' THEN
    v_display_name := v_login_id;
  END IF;

  RETURN QUERY
  INSERT INTO public.clinic_staff (clinic_id, login_id, display_name, password_hash)
  VALUES (
    p_clinic_id,
    v_login_id,
    v_display_name,
    extensions.crypt(p_password, extensions.gen_salt('bf'))
  )
  RETURNING
    clinic_staff.id,
    clinic_staff.clinic_id,
    clinic_staff.login_id,
    clinic_staff.display_name,
    clinic_staff.is_active,
    clinic_staff.created_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_clinic_staff(
  p_staff_id uuid,
  p_display_name text DEFAULT NULL,
  p_is_active boolean DEFAULT NULL,
  p_new_password text DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  clinic_id uuid,
  login_id text,
  display_name text,
  is_active boolean,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION '管理者権限が必要です';
  END IF;

  IF p_new_password IS NOT NULL AND p_new_password <> '' AND length(p_new_password) < 6 THEN
    RAISE EXCEPTION 'パスワードは6文字以上で入力してください';
  END IF;

  RETURN QUERY
  UPDATE public.clinic_staff cs
  SET
    display_name = COALESCE(NULLIF(trim(p_display_name), ''), cs.display_name),
    is_active = COALESCE(p_is_active, cs.is_active),
    password_hash = CASE
      WHEN p_new_password IS NOT NULL AND p_new_password <> ''
        THEN extensions.crypt(p_new_password, extensions.gen_salt('bf'))
      ELSE cs.password_hash
    END
  WHERE cs.id = p_staff_id
  RETURNING cs.id, cs.clinic_id, cs.login_id, cs.display_name, cs.is_active, cs.created_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_clinic_staff(p_staff_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION '管理者権限が必要です';
  END IF;

  DELETE FROM public.clinic_staff WHERE id = p_staff_id;
END;
$$;

-- 8. スタッフ認証・発券・管理 RPC
CREATE OR REPLACE FUNCTION public.staff_login(
  p_slug text,
  p_login_id text,
  p_password text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_clinic public.clinics%ROWTYPE;
  v_staff public.clinic_staff%ROWTYPE;
  v_token text;
BEGIN
  SELECT * INTO v_clinic
  FROM public.clinics
  WHERE slug = lower(trim(p_slug));

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_staff
  FROM public.clinic_staff
  WHERE clinic_id = v_clinic.id
    AND login_id = lower(trim(p_login_id))
    AND is_active = true
    AND password_hash = extensions.crypt(p_password, password_hash);

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  DELETE FROM public.clinic_staff_sessions
  WHERE staff_id = v_staff.id AND expires_at <= now();

  v_token := encode(extensions.gen_random_bytes(32), 'hex');

  INSERT INTO public.clinic_staff_sessions (token, staff_id, clinic_id, expires_at)
  VALUES (v_token, v_staff.id, v_clinic.id, now() + interval '24 hours');

  RETURN jsonb_build_object(
    'token', v_token,
    'clinic', jsonb_build_object(
      'id', v_clinic.id,
      'owner_user_id', v_clinic.owner_user_id,
      'name', v_clinic.name,
      'slug', v_clinic.slug,
      'current_session_id', v_clinic.current_session_id,
      'created_at', v_clinic.created_at
    ),
    'staff', jsonb_build_object(
      'id', v_staff.id,
      'login_id', v_staff.login_id,
      'display_name', v_staff.display_name
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_get_session_info(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic public.clinics%ROWTYPE;
  v_staff public.clinic_staff%ROWTYPE;
BEGIN
  SELECT c.* INTO v_clinic
  FROM public.clinic_staff_sessions s
  JOIN public.clinic_staff st ON st.id = s.staff_id
  JOIN public.clinics c ON c.id = s.clinic_id
  WHERE s.token = p_token
    AND s.expires_at > now()
    AND st.is_active = true;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT st.* INTO v_staff
  FROM public.clinic_staff_sessions s
  JOIN public.clinic_staff st ON st.id = s.staff_id
  WHERE s.token = p_token;

  RETURN jsonb_build_object(
    'token', p_token,
    'clinic', jsonb_build_object(
      'id', v_clinic.id,
      'owner_user_id', v_clinic.owner_user_id,
      'name', v_clinic.name,
      'slug', v_clinic.slug,
      'current_session_id', v_clinic.current_session_id,
      'created_at', v_clinic.created_at
    ),
    'staff', jsonb_build_object(
      'id', v_staff.id,
      'login_id', v_staff.login_id,
      'display_name', v_staff.display_name
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_logout(p_token text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.clinic_staff_sessions WHERE token = p_token;
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_get_tickets(p_token text)
RETURNS SETOF public.tickets
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic_id uuid;
  v_session_id integer;
BEGIN
  SELECT c.id, c.current_session_id
  INTO v_clinic_id, v_session_id
  FROM public.clinic_staff_sessions s
  JOIN public.clinic_staff st ON st.id = s.staff_id
  JOIN public.clinics c ON c.id = s.clinic_id
  WHERE s.token = p_token
    AND s.expires_at > now()
    AND st.is_active = true;

  IF v_clinic_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  RETURN QUERY
  SELECT t.*
  FROM public.tickets t
  WHERE t.clinic_id = v_clinic_id
    AND t.session_id = v_session_id
  ORDER BY t.ticket_number ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_issue_ticket(p_token text)
RETURNS public.tickets
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic_id uuid;
  v_session_id integer;
  v_next_number integer;
  v_passcode text;
  v_ticket public.tickets%ROWTYPE;
BEGIN
  SELECT s.clinic_id INTO v_clinic_id
  FROM public.clinic_staff_sessions s
  JOIN public.clinic_staff st ON st.id = s.staff_id
  WHERE s.token = p_token
    AND s.expires_at > now()
    AND st.is_active = true;

  IF v_clinic_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT current_session_id INTO v_session_id
  FROM public.clinics
  WHERE id = v_clinic_id
  FOR UPDATE;

  SELECT COALESCE(MAX(ticket_number), 0) + 1 INTO v_next_number
  FROM public.tickets
  WHERE clinic_id = v_clinic_id
    AND session_id = v_session_id;

  v_passcode := lpad((floor(random() * 10000))::int::text, 4, '0');

  INSERT INTO public.tickets (clinic_id, session_id, ticket_number, passcode, status)
  VALUES (v_clinic_id, v_session_id, v_next_number, v_passcode, 'waiting')
  RETURNING * INTO v_ticket;

  RETURN v_ticket;
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_update_ticket_status(
  p_token text,
  p_ticket_id uuid,
  p_status text
)
RETURNS public.tickets
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic_id uuid;
  v_ticket public.tickets%ROWTYPE;
BEGIN
  SELECT s.clinic_id INTO v_clinic_id
  FROM public.clinic_staff_sessions s
  JOIN public.clinic_staff st ON st.id = s.staff_id
  WHERE s.token = p_token
    AND s.expires_at > now()
    AND st.is_active = true;

  IF v_clinic_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_status NOT IN ('waiting', 'calling', 'done', 'cancelled') THEN
    RAISE EXCEPTION 'INVALID_STATUS';
  END IF;

  UPDATE public.tickets
  SET
    status = p_status,
    called_at = CASE WHEN p_status = 'calling' THEN now() ELSE called_at END,
    completed_at = CASE WHEN p_status IN ('done', 'cancelled') THEN now() ELSE completed_at END
  WHERE id = p_ticket_id
    AND clinic_id = v_clinic_id
  RETURNING * INTO v_ticket;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TICKET_NOT_FOUND';
  END IF;

  RETURN v_ticket;
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_reset_queue_session(p_token text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic_id uuid;
  v_next_session integer;
BEGIN
  SELECT s.clinic_id INTO v_clinic_id
  FROM public.clinic_staff_sessions s
  JOIN public.clinic_staff st ON st.id = s.staff_id
  WHERE s.token = p_token
    AND s.expires_at > now()
    AND st.is_active = true;

  IF v_clinic_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  UPDATE public.clinics
  SET current_session_id = current_session_id + 1
  WHERE id = v_clinic_id
  RETURNING current_session_id INTO v_next_session;

  UPDATE public.clinic_queue_state
  SET
    session_id = v_next_session,
    current_number = NULL,
    waiting_count = 0,
    updated_at = now()
  WHERE clinic_id = v_clinic_id;

  RETURN v_next_session;
END;
$$;

-- Realtime 公開用 Publication 設定
ALTER PUBLICATION supabase_realtime ADD TABLE public.clinic_queue_state;

-- 権限付与
GRANT EXECUTE ON FUNCTION public.verify_ticket(text, integer, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_clinic_staff(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_clinic_staff(uuid, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_clinic_staff(uuid, text, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_clinic_staff(uuid) TO authenticated;

GRANT EXECUTE ON FUNCTION public.staff_login(text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_get_session_info(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_logout(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_get_tickets(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_issue_ticket(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_update_ticket_status(text, uuid, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_reset_queue_session(text) TO anon, authenticated;
