package store

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

type AccountRecord struct {
	ID          string `json:"id"`
	Label       string `json:"label"`
	PhoneHint   string `json:"phone_hint"`
	JID         string `json:"jid"`
	LID         string `json:"lid"`
	Phone       string `json:"phone"`
	PushName    string `json:"push_name"`
	AutoConnect bool   `json:"auto_connect"`
	CreatedAt   string `json:"created_at"`
	UpdatedAt   string `json:"updated_at"`
}

type AccountStats struct {
	ChatCount    int    `json:"chat_count"`
	MessageCount int    `json:"message_count"`
	UnreadChats  int    `json:"unread_chats"`
	LastMsgAt    string `json:"last_msg_at"`
}

type ChatRecord struct {
	AccountID      string `json:"account_id"`
	AccountLabel   string `json:"account_label,omitempty"`
	ChatJID        string `json:"chat_jid"`
	ChatType       string `json:"chat_type"`
	Name           string `json:"name"`
	Phone          string `json:"phone"`
	UnreadCount    int    `json:"unread_count"`
	MutedUntil     int64  `json:"muted_until"`
	IsMuted        bool   `json:"is_muted"`
	Archived       bool   `json:"archived"`
	Pinned         bool   `json:"pinned"`
	AIPolicy       string `json:"ai_policy"`
	LastMsgTS      int64  `json:"last_msg_ts"`
	LastMsgISO     string `json:"last_msg_iso"`
	LastMsgPreview string `json:"last_msg_preview"`
	LastMsgFromMe  bool   `json:"last_msg_from_me"`
	MessageCount   int    `json:"message_count,omitempty"`
}

type MessageRecord struct {
	ID                    int64  `json:"id"`
	AccountID             string `json:"account_id"`
	AccountLabel          string `json:"account_label,omitempty"`
	ChatJID               string `json:"chat_jid"`
	ChatName              string `json:"chat_name,omitempty"`
	MsgID                 string `json:"msg_id"`
	SenderJID             string `json:"sender_jid"`
	SenderName            string `json:"sender_name"`
	FromMe                bool   `json:"from_me"`
	MsgType               string `json:"msg_type"`
	Body                  string `json:"body"`
	QuotedID              string `json:"quoted_id,omitempty"`
	QuotedPreview         string `json:"quoted_preview,omitempty"`
	TimestampUnix         int64  `json:"timestamp_unix"`
	TimestampISO          string `json:"timestamp_iso"`
	IsEdited              bool   `json:"is_edited"`
	MediaType             string `json:"media_type,omitempty"`
	AudioPath             string `json:"audio_path,omitempty"`
	AudioDurationSec      int    `json:"audio_duration_sec,omitempty"`
	AudioMime             string `json:"audio_mime,omitempty"`
	AudioIsPTT            bool   `json:"audio_is_ptt,omitempty"`
	AudioIsForwarded      bool   `json:"audio_is_forwarded,omitempty"`
	TranscriptStatus      string `json:"transcript_status,omitempty"`
	TranscriptEn          string `json:"transcript_en,omitempty"`
	TranscriptVerbatim    string `json:"transcript_verbatim,omitempty"`
	TranscriptRecordingID string `json:"transcript_recording_id,omitempty"`
}

type VoiceNoteRecord struct {
	ID                    int64  `json:"id"`
	AccountID             string `json:"account_id"`
	AccountLabel          string `json:"account_label"`
	ChatJID               string `json:"chat_jid"`
	ChatName              string `json:"chat_name"`
	ChatType              string `json:"chat_type"`
	ChatAIPolicy          string `json:"ai_policy"`
	ChatIsMuted           bool   `json:"is_muted"`
	ChatArchived          bool   `json:"archived"`
	MsgID                 string `json:"msg_id"`
	SenderJID             string `json:"sender_jid"`
	SenderName            string `json:"sender_name"`
	FromMe                bool   `json:"from_me"`
	Body                  string `json:"body"`
	TimestampUnix         int64  `json:"timestamp_unix"`
	TimestampISO          string `json:"timestamp_iso"`
	AudioPath             string `json:"audio_path"`
	AudioDurationSec      int    `json:"audio_duration_sec"`
	AudioMime             string `json:"audio_mime"`
	AudioIsPTT            bool   `json:"audio_is_ptt"`
	AudioIsForwarded      bool   `json:"audio_is_forwarded"`
	TranscriptStatus      string `json:"transcript_status"`
	TranscriptEn          string `json:"transcript_en,omitempty"`
	TranscriptVerbatim    string `json:"transcript_verbatim,omitempty"`
	TranscriptRecordingID string `json:"transcript_recording_id,omitempty"`
}

type ConnEventRecord struct {
	ID        int64  `json:"id"`
	AccountID string `json:"account_id"`
	EventType string `json:"event_type"`
	Detail    string `json:"detail"`
	CreatedAt string `json:"created_at"`
}

type DigestChat struct {
	AccountID    string          `json:"account_id"`
	AccountLabel string          `json:"account_label"`
	ChatJID      string          `json:"chat_jid"`
	ChatType     string          `json:"chat_type"`
	Title        string          `json:"title"`
	Phone        string          `json:"phone"`
	UnreadCount  int             `json:"unread_count"`
	IsMuted      bool            `json:"is_muted"`
	AIPolicy     string          `json:"ai_policy"`
	LastMsgISO   string          `json:"last_msg_iso"`
	Messages     []MessageRecord `json:"messages"`
}

type Archive struct {
	db *sql.DB
}

func OpenArchive(dbPath string) (*Archive, error) {
	if err := os.MkdirAll(filepath.Dir(dbPath), 0o700); err != nil {
		return nil, fmt.Errorf("mkdir archive dir: %w", err)
	}
	dsn := fmt.Sprintf(
		"file:%s?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=busy_timeout(10000)&_pragma=temp_store(MEMORY)&_pragma=cache_size(-16000)",
		dbPath,
	)
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open archive db: %w", err)
	}
	// Single writer pool prevents SQLITE_BUSY across concurrent history syncs and live events.
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)

	a := &Archive{db: db}
	if err := a.initSchema(); err != nil {
		_ = db.Close()
		return nil, err
	}
	if err := a.seedDefaultAccounts(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return a, nil
}

func (a *Archive) Close() error {
	if a.db == nil {
		return nil
	}
	return a.db.Close()
}

func (a *Archive) initSchema() error {
	schema := `
CREATE TABLE IF NOT EXISTS wa_accounts (
	id TEXT PRIMARY KEY,
	label TEXT NOT NULL,
	phone_hint TEXT NOT NULL DEFAULT '',
	jid TEXT NOT NULL DEFAULT '',
	lid TEXT NOT NULL DEFAULT '',
	phone TEXT NOT NULL DEFAULT '',
	push_name TEXT NOT NULL DEFAULT '',
	auto_connect INTEGER NOT NULL DEFAULT 1,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS wa_contacts (
	account_id TEXT NOT NULL,
	jid TEXT NOT NULL,
	phone TEXT NOT NULL DEFAULT '',
	full_name TEXT NOT NULL DEFAULT '',
	push_name TEXT NOT NULL DEFAULT '',
	business_name TEXT NOT NULL DEFAULT '',
	updated_at TEXT NOT NULL,
	PRIMARY KEY (account_id, jid)
);
CREATE INDEX IF NOT EXISTS idx_wa_contacts_phone ON wa_contacts(account_id, phone);

CREATE TABLE IF NOT EXISTS wa_chats (
	account_id TEXT NOT NULL,
	chat_jid TEXT NOT NULL,
	chat_type TEXT NOT NULL DEFAULT 'dm',
	name TEXT NOT NULL DEFAULT '',
	phone TEXT NOT NULL DEFAULT '',
	unread_count INTEGER NOT NULL DEFAULT 0,
	muted_until INTEGER NOT NULL DEFAULT 0,
	archived INTEGER NOT NULL DEFAULT 0,
	pinned INTEGER NOT NULL DEFAULT 0,
	ai_policy TEXT NOT NULL DEFAULT 'default',
	last_msg_ts INTEGER NOT NULL DEFAULT 0,
	last_msg_preview TEXT NOT NULL DEFAULT '',
	last_msg_from_me INTEGER NOT NULL DEFAULT 0,
	updated_at TEXT NOT NULL,
	PRIMARY KEY (account_id, chat_jid)
);
CREATE INDEX IF NOT EXISTS idx_wa_chats_recent ON wa_chats(account_id, last_msg_ts DESC);
CREATE INDEX IF NOT EXISTS idx_wa_chats_policy ON wa_chats(account_id, ai_policy);

CREATE TABLE IF NOT EXISTS wa_messages (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	account_id TEXT NOT NULL,
	chat_jid TEXT NOT NULL,
	msg_id TEXT NOT NULL,
	sender_jid TEXT NOT NULL DEFAULT '',
	sender_name TEXT NOT NULL DEFAULT '',
	from_me INTEGER NOT NULL DEFAULT 0,
	msg_type TEXT NOT NULL DEFAULT 'text',
	body TEXT NOT NULL DEFAULT '',
	quoted_id TEXT NOT NULL DEFAULT '',
	quoted_preview TEXT NOT NULL DEFAULT '',
	timestamp_unix INTEGER NOT NULL DEFAULT 0,
	timestamp_iso TEXT NOT NULL DEFAULT '',
	is_edited INTEGER NOT NULL DEFAULT 0,
	media_type TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL,
	UNIQUE(account_id, chat_jid, msg_id)
);
CREATE INDEX IF NOT EXISTS idx_wa_msg_chat_ts ON wa_messages(account_id, chat_jid, timestamp_unix DESC);
CREATE INDEX IF NOT EXISTS idx_wa_msg_account_ts ON wa_messages(account_id, timestamp_unix DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS wa_messages_fts USING fts5(
	body,
	sender_name,
	account_id UNINDEXED,
	chat_jid UNINDEXED,
	content='wa_messages',
	content_rowid='id',
	tokenize='unicode61'
);

CREATE TRIGGER IF NOT EXISTS wa_messages_ai AFTER INSERT ON wa_messages BEGIN
	INSERT INTO wa_messages_fts(rowid, body, sender_name, account_id, chat_jid)
	VALUES (new.id, new.body, new.sender_name, new.account_id, new.chat_jid);
END;

CREATE TRIGGER IF NOT EXISTS wa_messages_ad AFTER DELETE ON wa_messages BEGIN
	INSERT INTO wa_messages_fts(wa_messages_fts, rowid, body, sender_name, account_id, chat_jid)
	VALUES ('delete', old.id, old.body, old.sender_name, old.account_id, old.chat_jid);
END;

CREATE TRIGGER IF NOT EXISTS wa_messages_au AFTER UPDATE ON wa_messages BEGIN
	INSERT INTO wa_messages_fts(wa_messages_fts, rowid, body, sender_name, account_id, chat_jid)
	VALUES ('delete', old.id, old.body, old.sender_name, old.account_id, old.chat_jid);
	INSERT INTO wa_messages_fts(rowid, body, sender_name, account_id, chat_jid)
	VALUES (new.id, new.body, new.sender_name, new.account_id, new.chat_jid);
END;

CREATE TABLE IF NOT EXISTS wa_conn_events (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	account_id TEXT NOT NULL,
	event_type TEXT NOT NULL,
	detail TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wa_conn_events_acc ON wa_conn_events(account_id, id DESC);
`
	_, err := a.db.Exec(schema)
	if err != nil {
		return err
	}
	return a.ensureVoiceNoteColumns()
}

func (a *Archive) ensureVoiceNoteColumns() error {
	rows, err := a.db.Query(`PRAGMA table_info(wa_messages)`)
	if err != nil {
		return err
	}
	existing := make(map[string]bool)
	for rows.Next() {
		var cid int
		var name, colType string
		var notNull, pk int
		var dflt sql.NullString
		if err := rows.Scan(&cid, &name, &colType, &notNull, &dflt, &pk); err == nil {
			existing[strings.ToLower(name)] = true
		}
	}
	_ = rows.Close()

	additions := []struct {
		name string
		ddl  string
	}{
		{"audio_path", "ALTER TABLE wa_messages ADD COLUMN audio_path TEXT NOT NULL DEFAULT ''"},
		{"audio_duration_sec", "ALTER TABLE wa_messages ADD COLUMN audio_duration_sec INTEGER NOT NULL DEFAULT 0"},
		{"audio_mime", "ALTER TABLE wa_messages ADD COLUMN audio_mime TEXT NOT NULL DEFAULT ''"},
		{"audio_is_ptt", "ALTER TABLE wa_messages ADD COLUMN audio_is_ptt INTEGER NOT NULL DEFAULT 0"},
		{"audio_is_forwarded", "ALTER TABLE wa_messages ADD COLUMN audio_is_forwarded INTEGER NOT NULL DEFAULT 0"},
		{"transcript_status", "ALTER TABLE wa_messages ADD COLUMN transcript_status TEXT NOT NULL DEFAULT ''"},
		{"transcript_en", "ALTER TABLE wa_messages ADD COLUMN transcript_en TEXT NOT NULL DEFAULT ''"},
		{"transcript_verbatim", "ALTER TABLE wa_messages ADD COLUMN transcript_verbatim TEXT NOT NULL DEFAULT ''"},
		{"transcript_recording_id", "ALTER TABLE wa_messages ADD COLUMN transcript_recording_id TEXT NOT NULL DEFAULT ''"},
	}
	for _, col := range additions {
		if !existing[col.name] {
			if _, err := a.db.Exec(col.ddl); err != nil {
				return fmt.Errorf("migrate wa_messages.%s: %w", col.name, err)
			}
		}
	}
	_, err = a.db.Exec(`CREATE INDEX IF NOT EXISTS idx_wa_msg_voice_pending ON wa_messages(transcript_status, timestamp_unix DESC)`)
	return err
}

func (a *Archive) seedDefaultAccounts() error {
	now := time.Now().UTC().Format(time.RFC3339)
	defaults := []struct {
		id        string
		label     string
		phoneHint string
	}{
		{id: "primary", label: "Primary", phoneHint: "+1"},
		{id: "secondary", label: "Secondary", phoneHint: "+44"},
	}
	for _, d := range defaults {
		_, err := a.db.Exec(`
			INSERT OR IGNORE INTO wa_accounts (id, label, phone_hint, auto_connect, created_at, updated_at)
			VALUES (?, ?, ?, 1, ?, ?)
		`, d.id, d.label, d.phoneHint, now, now)
		if err != nil {
			return err
		}
	}
	return nil
}

func (a *Archive) ListAccounts(ctx context.Context) ([]AccountRecord, error) {
	rows, err := a.db.QueryContext(ctx, `
		SELECT id, label, phone_hint, jid, lid, phone, push_name, auto_connect, created_at, updated_at
		FROM wa_accounts
		ORDER BY CASE id WHEN 'primary' THEN 0 WHEN 'secondary' THEN 1 ELSE 2 END, created_at ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []AccountRecord
	for rows.Next() {
		var r AccountRecord
		var auto int
		if err := rows.Scan(&r.ID, &r.Label, &r.PhoneHint, &r.JID, &r.LID, &r.Phone, &r.PushName, &auto, &r.CreatedAt, &r.UpdatedAt); err != nil {
			return nil, err
		}
		r.AutoConnect = auto != 0
		out = append(out, r)
	}
	return out, rows.Err()
}

func (a *Archive) GetAccount(ctx context.Context, id string) (*AccountRecord, error) {
	var r AccountRecord
	var auto int
	err := a.db.QueryRowContext(ctx, `
		SELECT id, label, phone_hint, jid, lid, phone, push_name, auto_connect, created_at, updated_at
		FROM wa_accounts WHERE id = ?
	`, id).Scan(&r.ID, &r.Label, &r.PhoneHint, &r.JID, &r.LID, &r.Phone, &r.PushName, &auto, &r.CreatedAt, &r.UpdatedAt)
	if err != nil {
		return nil, err
	}
	r.AutoConnect = auto != 0
	return &r, nil
}

func (a *Archive) UpdateAccountMeta(ctx context.Context, id string, label *string, phoneHint *string, autoConnect *bool) error {
	now := time.Now().UTC().Format(time.RFC3339)
	if label != nil {
		clean := strings.TrimSpace(*label)
		if clean != "" {
			if _, err := a.db.ExecContext(ctx, `UPDATE wa_accounts SET label = ?, updated_at = ? WHERE id = ?`, clean, now, id); err != nil {
				return err
			}
		}
	}
	if phoneHint != nil {
		if _, err := a.db.ExecContext(ctx, `UPDATE wa_accounts SET phone_hint = ?, updated_at = ? WHERE id = ?`, strings.TrimSpace(*phoneHint), now, id); err != nil {
			return err
		}
	}
	if autoConnect != nil {
		v := 0
		if *autoConnect {
			v = 1
		}
		if _, err := a.db.ExecContext(ctx, `UPDATE wa_accounts SET auto_connect = ?, updated_at = ? WHERE id = ?`, v, now, id); err != nil {
			return err
		}
	}
	return nil
}

func (a *Archive) UpdateAccountIdentity(ctx context.Context, id, jid, lid, phone, pushName string) error {
	now := time.Now().UTC().Format(time.RFC3339)
	_, err := a.db.ExecContext(ctx, `
		UPDATE wa_accounts
		SET jid = ?, lid = ?, phone = ?, push_name = ?, updated_at = ?
		WHERE id = ?
	`, jid, lid, phone, pushName, now, id)
	return err
}

func (a *Archive) ClearAccountIdentity(ctx context.Context, id string) error {
	now := time.Now().UTC().Format(time.RFC3339)
	_, err := a.db.ExecContext(ctx, `
		UPDATE wa_accounts SET jid = '', lid = '', phone = '', push_name = '', updated_at = ? WHERE id = ?
	`, now, id)
	return err
}

func (a *Archive) GetAccountStats(ctx context.Context, accountID string) (AccountStats, error) {
	var s AccountStats
	_ = a.db.QueryRowContext(ctx, `
		SELECT COUNT(*),
		       COALESCE(SUM(CASE WHEN unread_count > 0 AND archived = 0 AND ai_policy != 'block' THEN 1 ELSE 0 END), 0)
		FROM wa_chats
		WHERE account_id = ? AND chat_jid != 'status@broadcast'
	`, accountID).Scan(&s.ChatCount, &s.UnreadChats)

	var maxTS int64
	_ = a.db.QueryRowContext(ctx, `
		SELECT COUNT(*), COALESCE(MAX(timestamp_unix), 0)
		FROM wa_messages
		WHERE account_id = ?
	`, accountID).Scan(&s.MessageCount, &maxTS)
	if maxTS > 0 {
		s.LastMsgAt = time.Unix(maxTS, 0).UTC().Format(time.RFC3339)
	}
	return s, nil
}

func (a *Archive) UpsertContact(ctx context.Context, accountID, jid, phone, fullName, pushName, businessName string) error {
	if jid == "" {
		return nil
	}
	now := time.Now().UTC().Format(time.RFC3339)
	_, err := a.db.ExecContext(ctx, `
		INSERT INTO wa_contacts (account_id, jid, phone, full_name, push_name, business_name, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(account_id, jid) DO UPDATE SET
			phone = CASE WHEN excluded.phone != '' THEN excluded.phone ELSE wa_contacts.phone END,
			full_name = CASE WHEN excluded.full_name != '' THEN excluded.full_name ELSE wa_contacts.full_name END,
			push_name = CASE WHEN excluded.push_name != '' THEN excluded.push_name ELSE wa_contacts.push_name END,
			business_name = CASE WHEN excluded.business_name != '' THEN excluded.business_name ELSE wa_contacts.business_name END,
			updated_at = excluded.updated_at
	`, accountID, jid, phone, fullName, pushName, businessName, now)
	if err != nil {
		return err
	}
	bestName := firstNonEmpty(fullName, businessName, pushName)
	if bestName != "" {
		_, _ = a.db.ExecContext(ctx, `
			UPDATE wa_chats
			SET name = CASE WHEN name = '' OR name = chat_jid OR name = phone THEN ? ELSE name END,
			    phone = CASE WHEN phone = '' AND ? != '' THEN ? ELSE phone END,
			    updated_at = ?
			WHERE account_id = ? AND chat_jid = ? AND chat_type = 'dm'
		`, bestName, phone, phone, now, accountID, jid)
	}
	return nil
}

func (a *Archive) ResolveContactName(ctx context.Context, accountID, jid string) string {
	var fullName, businessName, pushName, phone string
	err := a.db.QueryRowContext(ctx, `
		SELECT full_name, business_name, push_name, phone
		FROM wa_contacts WHERE account_id = ? AND jid = ?
	`, accountID, jid).Scan(&fullName, &businessName, &pushName, &phone)
	if err == nil {
		if n := firstNonEmpty(fullName, businessName, pushName, phone); n != "" {
			return n
		}
	}
	return ""
}

func (a *Archive) ResolveContactNameByPhone(ctx context.Context, accountID, phone string) string {
	p := strings.TrimSpace(strings.TrimPrefix(phone, "+"))
	if p == "" {
		return ""
	}
	var fullName, businessName, pushName string
	err := a.db.QueryRowContext(ctx, `
		SELECT full_name, business_name, push_name
		FROM wa_contacts
		WHERE account_id = ? AND phone = ?
		ORDER BY CASE WHEN full_name != '' THEN 0 WHEN business_name != '' THEN 1 WHEN push_name != '' THEN 2 ELSE 3 END
		LIMIT 1
	`, accountID, p).Scan(&fullName, &businessName, &pushName)
	if err == nil {
		if n := firstNonEmpty(fullName, businessName, pushName); n != "" {
			return n
		}
	}
	return ""
}

type UpsertChatInput struct {
	AccountID      string
	ChatJID        string
	ChatType       string
	Name           string
	Phone          string
	UnreadCount    *int
	MutedUntil     *int64
	Archived       *bool
	Pinned         *bool
	LastMsgTS      int64
	LastMsgPreview string
	LastMsgFromMe  *bool
}

func (a *Archive) UpsertChat(ctx context.Context, in UpsertChatInput) error {
	if in.ChatJID == "" {
		return nil
	}
	now := time.Now().UTC().Format(time.RFC3339)
	chatType := in.ChatType
	if chatType == "" {
		chatType = InferChatType(in.ChatJID)
	}
	defaultPolicy := "default"
	if in.ChatJID == "status@broadcast" || chatType == "broadcast" {
		defaultPolicy = "block"
	}

	unreadVal := 0
	unreadSet := 0
	if in.UnreadCount != nil {
		unreadVal = *in.UnreadCount
		unreadSet = 1
	}
	mutedVal := int64(0)
	mutedSet := 0
	if in.MutedUntil != nil {
		mutedVal = *in.MutedUntil
		mutedSet = 1
	}
	archivedVal := 0
	archivedSet := 0
	if in.Archived != nil {
		if *in.Archived {
			archivedVal = 1
		}
		archivedSet = 1
	}
	pinnedVal := 0
	pinnedSet := 0
	if in.Pinned != nil {
		if *in.Pinned {
			pinnedVal = 1
		}
		pinnedSet = 1
	}
	fromMeVal := 0
	fromMeSet := 0
	if in.LastMsgFromMe != nil {
		if *in.LastMsgFromMe {
			fromMeVal = 1
		}
		fromMeSet = 1
	}

	preview := truncateRunes(strings.ReplaceAll(strings.TrimSpace(in.LastMsgPreview), "\n", " "), 220)

	_, err := a.db.ExecContext(ctx, `
		INSERT INTO wa_chats (
			account_id, chat_jid, chat_type, name, phone,
			unread_count, muted_until, archived, pinned, ai_policy,
			last_msg_ts, last_msg_preview, last_msg_from_me, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(account_id, chat_jid) DO UPDATE SET
			chat_type = CASE WHEN excluded.chat_type != '' THEN excluded.chat_type ELSE wa_chats.chat_type END,
			name = CASE
				WHEN excluded.name != '' AND excluded.name != excluded.chat_jid THEN excluded.name
				ELSE wa_chats.name
			END,
			phone = CASE WHEN excluded.phone != '' THEN excluded.phone ELSE wa_chats.phone END,
			unread_count = CASE WHEN ? = 1 THEN excluded.unread_count ELSE wa_chats.unread_count END,
			muted_until = CASE WHEN ? = 1 THEN excluded.muted_until ELSE wa_chats.muted_until END,
			archived = CASE WHEN ? = 1 THEN excluded.archived ELSE wa_chats.archived END,
			pinned = CASE WHEN ? = 1 THEN excluded.pinned ELSE wa_chats.pinned END,
			last_msg_ts = CASE WHEN excluded.last_msg_ts > wa_chats.last_msg_ts THEN excluded.last_msg_ts ELSE wa_chats.last_msg_ts END,
			last_msg_preview = CASE
				WHEN excluded.last_msg_ts >= wa_chats.last_msg_ts AND excluded.last_msg_preview != '' THEN excluded.last_msg_preview
				ELSE wa_chats.last_msg_preview
			END,
			last_msg_from_me = CASE
				WHEN excluded.last_msg_ts >= wa_chats.last_msg_ts AND ? = 1 THEN excluded.last_msg_from_me
				ELSE wa_chats.last_msg_from_me
			END,
			updated_at = excluded.updated_at
	`,
		in.AccountID, in.ChatJID, chatType, in.Name, in.Phone,
		unreadVal, mutedVal, archivedVal, pinnedVal, defaultPolicy,
		in.LastMsgTS, preview, fromMeVal, now,
		unreadSet, mutedSet, archivedSet, pinnedSet, fromMeSet,
	)
	return err
}

func (a *Archive) IncrementChatUnread(ctx context.Context, accountID, chatJID string) error {
	now := time.Now().UTC().Format(time.RFC3339)
	_, err := a.db.ExecContext(ctx, `
		UPDATE wa_chats SET unread_count = unread_count + 1, updated_at = ?
		WHERE account_id = ? AND chat_jid = ?
	`, now, accountID, chatJID)
	return err
}

func (a *Archive) SetChatUnread(ctx context.Context, accountID, chatJID string, unread int) error {
	now := time.Now().UTC().Format(time.RFC3339)
	_, err := a.db.ExecContext(ctx, `
		UPDATE wa_chats SET unread_count = ?, updated_at = ?
		WHERE account_id = ? AND chat_jid = ?
	`, unread, now, accountID, chatJID)
	return err
}

func (a *Archive) SetChatMute(ctx context.Context, accountID, chatJID string, mutedUntil int64) error {
	now := time.Now().UTC().Format(time.RFC3339)
	_, err := a.db.ExecContext(ctx, `
		UPDATE wa_chats SET muted_until = ?, updated_at = ?
		WHERE account_id = ? AND chat_jid = ?
	`, mutedUntil, now, accountID, chatJID)
	return err
}

func (a *Archive) SetChatArchive(ctx context.Context, accountID, chatJID string, archived bool) error {
	now := time.Now().UTC().Format(time.RFC3339)
	v := 0
	if archived {
		v = 1
	}
	_, err := a.db.ExecContext(ctx, `
		UPDATE wa_chats SET archived = ?, updated_at = ?
		WHERE account_id = ? AND chat_jid = ?
	`, v, now, accountID, chatJID)
	return err
}

func (a *Archive) SetChatPin(ctx context.Context, accountID, chatJID string, pinned bool) error {
	now := time.Now().UTC().Format(time.RFC3339)
	v := 0
	if pinned {
		v = 1
	}
	_, err := a.db.ExecContext(ctx, `
		UPDATE wa_chats SET pinned = ?, updated_at = ?
		WHERE account_id = ? AND chat_jid = ?
	`, v, now, accountID, chatJID)
	return err
}

func (a *Archive) SetChatAIPolicy(ctx context.Context, accountID, chatJID, policy string) error {
	switch policy {
	case "default", "always", "mute", "block":
	default:
		return fmt.Errorf("invalid ai_policy %q", policy)
	}
	now := time.Now().UTC().Format(time.RFC3339)
	res, err := a.db.ExecContext(ctx, `
		UPDATE wa_chats SET ai_policy = ?, updated_at = ?
		WHERE account_id = ? AND chat_jid = ?
	`, policy, now, accountID, chatJID)
	if err != nil {
		return err
	}
	rows, _ := res.RowsAffected()
	if rows == 0 {
		return fmt.Errorf("chat not found")
	}
	return nil
}

func (a *Archive) UpsertMessage(ctx context.Context, m MessageRecord) (bool, error) {
	if m.AccountID == "" || m.ChatJID == "" || m.MsgID == "" {
		return false, nil
	}
	now := time.Now().UTC().Format(time.RFC3339)
	fromMe := 0
	if m.FromMe {
		fromMe = 1
	}
	edited := 0
	if m.IsEdited {
		edited = 1
	}
	if m.TimestampISO == "" && m.TimestampUnix > 0 {
		m.TimestampISO = time.Unix(m.TimestampUnix, 0).UTC().Format(time.RFC3339)
	}

	var existingID int64
	var existingStatus string
	err := a.db.QueryRowContext(ctx, `
		SELECT id, transcript_status FROM wa_messages WHERE account_id = ? AND chat_jid = ? AND msg_id = ?
	`, m.AccountID, m.ChatJID, m.MsgID).Scan(&existingID, &existingStatus)

	if err == sql.ErrNoRows {
		isPTT := 0
		if m.AudioIsPTT {
			isPTT = 1
		}
		isFwd := 0
		if m.AudioIsForwarded {
			isFwd = 1
		}
		_, err = a.db.ExecContext(ctx, `
			INSERT INTO wa_messages (
				account_id, chat_jid, msg_id, sender_jid, sender_name,
				from_me, msg_type, body, quoted_id, quoted_preview,
				timestamp_unix, timestamp_iso, is_edited, media_type,
				audio_path, audio_duration_sec, audio_mime, audio_is_ptt, audio_is_forwarded, transcript_status,
				created_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`,
			m.AccountID, m.ChatJID, m.MsgID, m.SenderJID, m.SenderName,
			fromMe, m.MsgType, m.Body, m.QuotedID, m.QuotedPreview,
			m.TimestampUnix, m.TimestampISO, edited, m.MediaType,
			m.AudioPath, m.AudioDurationSec, m.AudioMime, isPTT, isFwd, m.TranscriptStatus,
			now,
		)
		return err == nil, err
	}
	if err != nil {
		return false, err
	}

	// Never overwrite a completed voice note transcript body with a raw "[Voice note] (12s)" placeholder on history replay.
	nextBody := m.Body
	if existingStatus == "done" && m.MsgType == "audio" && !m.IsEdited {
		nextBody = ""
	}

	_, err = a.db.ExecContext(ctx, `
		UPDATE wa_messages
		SET sender_name = CASE WHEN ? != '' THEN ? ELSE sender_name END,
		    body = CASE WHEN ? != '' THEN ? ELSE body END,
		    is_edited = CASE WHEN ? = 1 THEN 1 ELSE is_edited END,
		    media_type = CASE WHEN ? != '' THEN ? ELSE media_type END,
		    audio_duration_sec = CASE WHEN ? > 0 AND audio_duration_sec = 0 THEN ? ELSE audio_duration_sec END,
		    audio_mime = CASE WHEN ? != '' AND audio_mime = '' THEN ? ELSE audio_mime END
		WHERE id = ?
	`, m.SenderName, m.SenderName, nextBody, nextBody, edited, m.MediaType, m.MediaType, m.AudioDurationSec, m.AudioDurationSec, m.AudioMime, m.AudioMime, existingID)
	return false, err
}

func (a *Archive) HasAudioOrTranscript(ctx context.Context, accountID, chatJID, msgID string) (hasAudio bool, status string) {
	var audioPath string
	err := a.db.QueryRowContext(ctx, `
		SELECT audio_path, transcript_status
		FROM wa_messages
		WHERE account_id = ? AND chat_jid = ? AND msg_id = ?
	`, accountID, chatJID, msgID).Scan(&audioPath, &status)
	if err != nil {
		return false, ""
	}
	return strings.TrimSpace(audioPath) != "", status
}

func (a *Archive) GetChatPolicy(ctx context.Context, accountID, chatJID string) (policy string, mutedUntil int64, archived bool) {
	var archInt int
	err := a.db.QueryRowContext(ctx, `
		SELECT ai_policy, muted_until, archived
		FROM wa_chats
		WHERE account_id = ? AND chat_jid = ?
	`, accountID, chatJID).Scan(&policy, &mutedUntil, &archInt)
	if err != nil {
		return "default", 0, false
	}
	return policy, mutedUntil, archInt != 0
}

func (a *Archive) SetMessageAudio(ctx context.Context, accountID, chatJID, msgID, audioPath string, durationSec int, mime, status string) (*VoiceNoteRecord, error) {
	if status == "" {
		status = "pending"
	}
	_, err := a.db.ExecContext(ctx, `
		UPDATE wa_messages
		SET audio_path = ?,
		    audio_duration_sec = CASE WHEN ? > 0 THEN ? ELSE audio_duration_sec END,
		    audio_mime = CASE WHEN ? != '' THEN ? ELSE audio_mime END,
		    transcript_status = CASE WHEN transcript_status = 'done' THEN 'done' ELSE ? END
		WHERE account_id = ? AND chat_jid = ? AND msg_id = ?
	`, audioPath, durationSec, durationSec, mime, mime, status, accountID, chatJID, msgID)
	if err != nil {
		return nil, err
	}
	return a.GetVoiceNote(ctx, accountID, chatJID, msgID)
}

func (a *Archive) GetVoiceNote(ctx context.Context, accountID, chatJID, msgID string) (*VoiceNoteRecord, error) {
	nowUnix := time.Now().Unix()
	var r VoiceNoteRecord
	var fromMe, archived, isPTT, isFwd int
	var mutedUntil int64
	err := a.db.QueryRowContext(ctx, `
		SELECT m.id, m.account_id, COALESCE(a.label, m.account_id), m.chat_jid,
		       COALESCE(NULLIF(c.name, ''), NULLIF(c.phone, ''), m.chat_jid),
		       COALESCE(c.chat_type, 'dm'), COALESCE(c.ai_policy, 'default'),
		       COALESCE(c.muted_until, 0), COALESCE(c.archived, 0),
		       m.msg_id, m.sender_jid, m.sender_name, m.from_me, m.body,
		       m.timestamp_unix, m.timestamp_iso,
		       m.audio_path, m.audio_duration_sec, m.audio_mime,
		       m.audio_is_ptt, m.audio_is_forwarded,
		       m.transcript_status, m.transcript_en, m.transcript_verbatim, m.transcript_recording_id
		FROM wa_messages m
		LEFT JOIN wa_accounts a ON a.id = m.account_id
		LEFT JOIN wa_chats c ON c.account_id = m.account_id AND c.chat_jid = m.chat_jid
		WHERE m.account_id = ? AND m.chat_jid = ? AND m.msg_id = ?
	`, accountID, chatJID, msgID).Scan(
		&r.ID, &r.AccountID, &r.AccountLabel, &r.ChatJID,
		&r.ChatName, &r.ChatType, &r.ChatAIPolicy,
		&mutedUntil, &archived,
		&r.MsgID, &r.SenderJID, &r.SenderName, &fromMe, &r.Body,
		&r.TimestampUnix, &r.TimestampISO,
		&r.AudioPath, &r.AudioDurationSec, &r.AudioMime,
		&isPTT, &isFwd,
		&r.TranscriptStatus, &r.TranscriptEn, &r.TranscriptVerbatim, &r.TranscriptRecordingID,
	)
	if err != nil {
		return nil, err
	}
	r.FromMe = fromMe != 0
	r.ChatArchived = archived != 0
	r.ChatIsMuted = mutedUntil == -1 || mutedUntil > nowUnix
	r.AudioIsPTT = isPTT != 0
	r.AudioIsForwarded = isFwd != 0
	return &r, nil
}

func (a *Archive) ListVoiceNotes(ctx context.Context, status, accountID string, limit int) ([]VoiceNoteRecord, error) {
	if limit <= 0 || limit > 150 {
		limit = 30
	}
	nowUnix := time.Now().Unix()
	var where []string
	var args []any
	where = append(where, "m.msg_type = 'audio'")
	where = append(where, "m.audio_path != ''")
	if status != "" && status != "all" {
		where = append(where, "m.transcript_status = ?")
		args = append(args, status)
	}
	if accountID != "" && accountID != "all" {
		where = append(where, "m.account_id = ?")
		args = append(args, accountID)
	}
	args = append(args, limit)

	query := fmt.Sprintf(`
		SELECT m.id, m.account_id, COALESCE(a.label, m.account_id), m.chat_jid,
		       COALESCE(NULLIF(c.name, ''), NULLIF(c.phone, ''), m.chat_jid),
		       COALESCE(c.chat_type, 'dm'), COALESCE(c.ai_policy, 'default'),
		       COALESCE(c.muted_until, 0), COALESCE(c.archived, 0),
		       m.msg_id, m.sender_jid, m.sender_name, m.from_me, m.body,
		       m.timestamp_unix, m.timestamp_iso,
		       m.audio_path, m.audio_duration_sec, m.audio_mime,
		       m.audio_is_ptt, m.audio_is_forwarded,
		       m.transcript_status, m.transcript_en, m.transcript_verbatim, m.transcript_recording_id
		FROM wa_messages m
		LEFT JOIN wa_accounts a ON a.id = m.account_id
		LEFT JOIN wa_chats c ON c.account_id = m.account_id AND c.chat_jid = m.chat_jid
		WHERE %s
		ORDER BY m.timestamp_unix DESC, m.id DESC
		LIMIT ?
	`, strings.Join(where, " AND "))

	rows, err := a.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []VoiceNoteRecord
	for rows.Next() {
		var r VoiceNoteRecord
		var fromMe, archived, isPTT, isFwd int
		var mutedUntil int64
		if err := rows.Scan(
			&r.ID, &r.AccountID, &r.AccountLabel, &r.ChatJID,
			&r.ChatName, &r.ChatType, &r.ChatAIPolicy,
			&mutedUntil, &archived,
			&r.MsgID, &r.SenderJID, &r.SenderName, &fromMe, &r.Body,
			&r.TimestampUnix, &r.TimestampISO,
			&r.AudioPath, &r.AudioDurationSec, &r.AudioMime,
			&isPTT, &isFwd,
			&r.TranscriptStatus, &r.TranscriptEn, &r.TranscriptVerbatim, &r.TranscriptRecordingID,
		); err != nil {
			return nil, err
		}
		r.FromMe = fromMe != 0
		r.ChatArchived = archived != 0
		r.ChatIsMuted = mutedUntil == -1 || mutedUntil > nowUnix
		r.AudioIsPTT = isPTT != 0
		r.AudioIsForwarded = isFwd != 0
		out = append(out, r)
	}
	return out, rows.Err()
}

func (a *Archive) UpdateMessageTranscript(ctx context.Context, accountID, chatJID, msgID, status, transcriptEn, transcriptVerbatim, recordingID string) (*VoiceNoteRecord, error) {
	if accountID == "" || chatJID == "" || msgID == "" {
		return nil, fmt.Errorf("account_id, chat_jid, and msg_id are required")
	}
	switch status {
	case "pending", "processing", "done", "failed", "skipped":
	default:
		return nil, fmt.Errorf("invalid transcript status %q", status)
	}

	var durationSec int
	var tsUnix int64
	err := a.db.QueryRowContext(ctx, `
		SELECT audio_duration_sec, timestamp_unix
		FROM wa_messages
		WHERE account_id = ? AND chat_jid = ? AND msg_id = ?
	`, accountID, chatJID, msgID).Scan(&durationSec, &tsUnix)
	if err != nil {
		return nil, err
	}

	cleanEn := strings.TrimSpace(transcriptEn)
	cleanVerbatim := strings.TrimSpace(transcriptVerbatim)
	nextBody := ""
	if status == "done" && cleanEn != "" {
		prefix := "[Voice note]"
		if durationSec > 0 {
			prefix = fmt.Sprintf("[Voice note %ds]", durationSec)
		}
		nextBody = prefix + " " + cleanEn
	}

	_, err = a.db.ExecContext(ctx, `
		UPDATE wa_messages
		SET transcript_status = ?,
		    transcript_en = CASE WHEN ? != '' THEN ? ELSE transcript_en END,
		    transcript_verbatim = CASE WHEN ? != '' THEN ? ELSE transcript_verbatim END,
		    transcript_recording_id = CASE WHEN ? != '' THEN ? ELSE transcript_recording_id END,
		    body = CASE WHEN ? != '' THEN ? ELSE body END
		WHERE account_id = ? AND chat_jid = ? AND msg_id = ?
	`, status, cleanEn, cleanEn, cleanVerbatim, cleanVerbatim, recordingID, recordingID, nextBody, nextBody, accountID, chatJID, msgID)
	if err != nil {
		return nil, err
	}

	// Keep chat preview fresh if this voice note is the latest message in the chat.
	if nextBody != "" && tsUnix > 0 {
		preview := truncateRunes(strings.ReplaceAll(nextBody, "\n", " "), 220)
		now := time.Now().UTC().Format(time.RFC3339)
		_, _ = a.db.ExecContext(ctx, `
			UPDATE wa_chats
			SET last_msg_preview = ?, updated_at = ?
			WHERE account_id = ? AND chat_jid = ? AND last_msg_ts = ?
		`, preview, now, accountID, chatJID, tsUnix)
	}

	return a.GetVoiceNote(ctx, accountID, chatJID, msgID)
}

type ListChatsFilter struct {
	AccountID       string
	Query           string
	ChatType        string
	Policy          string
	UnreadOnly      bool
	IncludeMuted    bool
	IncludeArchived bool
	IncludeBlocked  bool
	Limit           int
}

func (a *Archive) ListChats(ctx context.Context, f ListChatsFilter) ([]ChatRecord, error) {
	if f.Limit <= 0 || f.Limit > 200 {
		f.Limit = 60
	}
	nowUnix := time.Now().Unix()

	var where []string
	var args []any
	where = append(where, "c.chat_jid != 'status@broadcast'")
	if f.AccountID != "" && f.AccountID != "all" {
		where = append(where, "c.account_id = ?")
		args = append(args, f.AccountID)
	}
	if f.ChatType != "" && f.ChatType != "all" {
		where = append(where, "c.chat_type = ?")
		args = append(args, f.ChatType)
	}
	if f.Policy != "" && f.Policy != "all" {
		where = append(where, "c.ai_policy = ?")
		args = append(args, f.Policy)
	}
	if !f.IncludeBlocked {
		where = append(where, "c.ai_policy != 'block'")
	}
	if !f.IncludeArchived {
		where = append(where, "(c.archived = 0 OR c.ai_policy = 'always')")
	}
	if !f.IncludeMuted {
		where = append(where, "(c.ai_policy = 'always' OR (c.ai_policy != 'mute' AND (c.muted_until = 0 OR (c.muted_until > 0 AND c.muted_until < ?))))")
		args = append(args, nowUnix)
	}
	if f.UnreadOnly {
		where = append(where, "c.unread_count > 0")
	}
	if q := strings.TrimSpace(f.Query); q != "" {
		like := "%" + strings.ToLower(q) + "%"
		where = append(where, "(LOWER(c.name) LIKE ? OR LOWER(c.phone) LIKE ? OR LOWER(c.chat_jid) LIKE ? OR LOWER(c.last_msg_preview) LIKE ?)")
		args = append(args, like, like, like, like)
	}

	args = append(args, f.Limit)
	query := fmt.Sprintf(`
		SELECT c.account_id, COALESCE(a.label, c.account_id), c.chat_jid, c.chat_type,
		       c.name, c.phone, c.unread_count, c.muted_until, c.archived, c.pinned,
		       c.ai_policy, c.last_msg_ts, c.last_msg_preview, c.last_msg_from_me,
		       (SELECT COUNT(*) FROM wa_messages m WHERE m.account_id = c.account_id AND m.chat_jid = c.chat_jid)
		FROM wa_chats c
		LEFT JOIN wa_accounts a ON a.id = c.account_id
		WHERE %s
		ORDER BY c.pinned DESC, c.last_msg_ts DESC
		LIMIT ?
	`, strings.Join(where, " AND "))

	rows, err := a.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []ChatRecord
	for rows.Next() {
		var r ChatRecord
		var archived, pinned, fromMe int
		if err := rows.Scan(
			&r.AccountID, &r.AccountLabel, &r.ChatJID, &r.ChatType,
			&r.Name, &r.Phone, &r.UnreadCount, &r.MutedUntil, &archived, &pinned,
			&r.AIPolicy, &r.LastMsgTS, &r.LastMsgPreview, &fromMe, &r.MessageCount,
		); err != nil {
			return nil, err
		}
		r.Archived = archived != 0
		r.Pinned = pinned != 0
		r.LastMsgFromMe = fromMe != 0
		r.IsMuted = r.MutedUntil == -1 || r.MutedUntil > nowUnix
		if r.LastMsgTS > 0 {
			r.LastMsgISO = time.Unix(r.LastMsgTS, 0).UTC().Format(time.RFC3339)
		}
		if r.Name == "" {
			r.Name = firstNonEmpty(r.Phone, stripJIDDomain(r.ChatJID))
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (a *Archive) GetMessages(ctx context.Context, accountID, chatJID string, limit, sinceHours int) ([]MessageRecord, error) {
	if limit <= 0 || limit > 150 {
		limit = 40
	}
	var where []string
	var args []any
	where = append(where, "m.chat_jid = ?")
	args = append(args, chatJID)
	if accountID != "" && accountID != "all" {
		where = append(where, "m.account_id = ?")
		args = append(args, accountID)
	}
	if sinceHours > 0 {
		cutoff := time.Now().Add(-time.Duration(sinceHours) * time.Hour).Unix()
		where = append(where, "m.timestamp_unix >= ?")
		args = append(args, cutoff)
	}
	args = append(args, limit)

	query := fmt.Sprintf(`
		SELECT m.id, m.account_id, COALESCE(a.label, m.account_id), m.chat_jid,
		       COALESCE(c.name, m.chat_jid), m.msg_id, m.sender_jid, m.sender_name,
		       m.from_me, m.msg_type, m.body, m.quoted_id, m.quoted_preview,
		       m.timestamp_unix, m.timestamp_iso, m.is_edited, m.media_type,
		       m.audio_path, m.audio_duration_sec, m.audio_mime,
		       m.transcript_status, m.transcript_en, m.transcript_verbatim, m.transcript_recording_id
		FROM wa_messages m
		LEFT JOIN wa_accounts a ON a.id = m.account_id
		LEFT JOIN wa_chats c ON c.account_id = m.account_id AND c.chat_jid = m.chat_jid
		WHERE %s
		ORDER BY m.timestamp_unix DESC, m.id DESC
		LIMIT ?
	`, strings.Join(where, " AND "))

	rows, err := a.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []MessageRecord
	for rows.Next() {
		var r MessageRecord
		var fromMe, edited int
		if err := rows.Scan(
			&r.ID, &r.AccountID, &r.AccountLabel, &r.ChatJID,
			&r.ChatName, &r.MsgID, &r.SenderJID, &r.SenderName,
			&fromMe, &r.MsgType, &r.Body, &r.QuotedID, &r.QuotedPreview,
			&r.TimestampUnix, &r.TimestampISO, &edited, &r.MediaType,
			&r.AudioPath, &r.AudioDurationSec, &r.AudioMime,
			&r.TranscriptStatus, &r.TranscriptEn, &r.TranscriptVerbatim, &r.TranscriptRecordingID,
		); err != nil {
			return nil, err
		}
		r.FromMe = fromMe != 0
		r.IsEdited = edited != 0
		out = append(out, r)
	}
	// Reverse to chronological order.
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out, rows.Err()
}

func (a *Archive) SearchMessages(ctx context.Context, queryStr, accountID, chatJID string, limit int) ([]MessageRecord, error) {
	q := strings.TrimSpace(queryStr)
	if q == "" {
		return []MessageRecord{}, nil
	}
	if limit <= 0 || limit > 100 {
		limit = 30
	}

	// Build safe FTS5 query by quoting each whitespace-separated token with prefix wildcard.
	ftsExpr := buildSafeFTSQuery(q)

	var where []string
	var args []any
	where = append(where, "wa_messages_fts MATCH ?")
	args = append(args, ftsExpr)
	where = append(where, "COALESCE(c.ai_policy, 'default') != 'block'")
	if accountID != "" && accountID != "all" {
		where = append(where, "m.account_id = ?")
		args = append(args, accountID)
	}
	if chatJID != "" {
		where = append(where, "m.chat_jid = ?")
		args = append(args, chatJID)
	}
	args = append(args, limit)

	sqlStr := fmt.Sprintf(`
		SELECT m.id, m.account_id, COALESCE(a.label, m.account_id), m.chat_jid,
		       COALESCE(NULLIF(c.name, ''), NULLIF(c.phone, ''), m.chat_jid),
		       m.msg_id, m.sender_jid, m.sender_name,
		       m.from_me, m.msg_type, m.body, m.quoted_id, m.quoted_preview,
		       m.timestamp_unix, m.timestamp_iso, m.is_edited, m.media_type,
		       m.audio_path, m.audio_duration_sec, m.audio_mime,
		       m.transcript_status, m.transcript_en, m.transcript_verbatim, m.transcript_recording_id
		FROM wa_messages_fts
		JOIN wa_messages m ON m.id = wa_messages_fts.rowid
		LEFT JOIN wa_accounts a ON a.id = m.account_id
		LEFT JOIN wa_chats c ON c.account_id = m.account_id AND c.chat_jid = m.chat_jid
		WHERE %s
		ORDER BY m.timestamp_unix DESC
		LIMIT ?
	`, strings.Join(where, " AND "))

	rows, err := a.db.QueryContext(ctx, sqlStr, args...)
	if err != nil {
		// Fallback to LIKE if FTS syntax cannot parse unusual punctuation.
		return a.searchMessagesLike(ctx, q, accountID, chatJID, limit)
	}
	defer rows.Close()

	var out []MessageRecord
	for rows.Next() {
		var r MessageRecord
		var fromMe, edited int
		if err := rows.Scan(
			&r.ID, &r.AccountID, &r.AccountLabel, &r.ChatJID,
			&r.ChatName, &r.MsgID, &r.SenderJID, &r.SenderName,
			&fromMe, &r.MsgType, &r.Body, &r.QuotedID, &r.QuotedPreview,
			&r.TimestampUnix, &r.TimestampISO, &edited, &r.MediaType,
			&r.AudioPath, &r.AudioDurationSec, &r.AudioMime,
			&r.TranscriptStatus, &r.TranscriptEn, &r.TranscriptVerbatim, &r.TranscriptRecordingID,
		); err != nil {
			return nil, err
		}
		r.FromMe = fromMe != 0
		r.IsEdited = edited != 0
		out = append(out, r)
	}
	return out, rows.Err()
}

func (a *Archive) searchMessagesLike(ctx context.Context, q, accountID, chatJID string, limit int) ([]MessageRecord, error) {
	like := "%" + strings.ToLower(q) + "%"
	var where []string
	var args []any
	where = append(where, "(LOWER(m.body) LIKE ? OR LOWER(m.sender_name) LIKE ?)")
	args = append(args, like, like)
	where = append(where, "COALESCE(c.ai_policy, 'default') != 'block'")
	if accountID != "" && accountID != "all" {
		where = append(where, "m.account_id = ?")
		args = append(args, accountID)
	}
	if chatJID != "" {
		where = append(where, "m.chat_jid = ?")
		args = append(args, chatJID)
	}
	args = append(args, limit)

	sqlStr := fmt.Sprintf(`
		SELECT m.id, m.account_id, COALESCE(a.label, m.account_id), m.chat_jid,
		       COALESCE(NULLIF(c.name, ''), NULLIF(c.phone, ''), m.chat_jid),
		       m.msg_id, m.sender_jid, m.sender_name,
		       m.from_me, m.msg_type, m.body, m.quoted_id, m.quoted_preview,
		       m.timestamp_unix, m.timestamp_iso, m.is_edited, m.media_type,
		       m.audio_path, m.audio_duration_sec, m.audio_mime,
		       m.transcript_status, m.transcript_en, m.transcript_verbatim, m.transcript_recording_id
		FROM wa_messages m
		LEFT JOIN wa_accounts a ON a.id = m.account_id
		LEFT JOIN wa_chats c ON c.account_id = m.account_id AND c.chat_jid = m.chat_jid
		WHERE %s
		ORDER BY m.timestamp_unix DESC
		LIMIT ?
	`, strings.Join(where, " AND "))

	rows, err := a.db.QueryContext(ctx, sqlStr, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []MessageRecord
	for rows.Next() {
		var r MessageRecord
		var fromMe, edited int
		if err := rows.Scan(
			&r.ID, &r.AccountID, &r.AccountLabel, &r.ChatJID,
			&r.ChatName, &r.MsgID, &r.SenderJID, &r.SenderName,
			&fromMe, &r.MsgType, &r.Body, &r.QuotedID, &r.QuotedPreview,
			&r.TimestampUnix, &r.TimestampISO, &edited, &r.MediaType,
			&r.AudioPath, &r.AudioDurationSec, &r.AudioMime,
			&r.TranscriptStatus, &r.TranscriptEn, &r.TranscriptVerbatim, &r.TranscriptRecordingID,
		); err != nil {
			return nil, err
		}
		r.FromMe = fromMe != 0
		r.IsEdited = edited != 0
		out = append(out, r)
	}
	return out, rows.Err()
}

func (a *Archive) GetDigest(ctx context.Context, accountID string, sinceHours int, unreadOnly, includeMuted bool, maxChats, msgsPerChat int) ([]DigestChat, error) {
	if maxChats <= 0 || maxChats > 50 {
		maxChats = 25
	}
	if msgsPerChat <= 0 || msgsPerChat > 25 {
		msgsPerChat = 10
	}
	if sinceHours <= 0 {
		sinceHours = 24
	}
	cutoff := time.Now().Add(-time.Duration(sinceHours) * time.Hour).Unix()

	chats, err := a.ListChats(ctx, ListChatsFilter{
		AccountID:       accountID,
		UnreadOnly:      unreadOnly,
		IncludeMuted:    includeMuted,
		IncludeArchived: false,
		IncludeBlocked:  false,
		Limit:           maxChats * 2,
	})
	if err != nil {
		return nil, err
	}

	var digest []DigestChat
	for _, c := range chats {
		if c.ChatType == "newsletter" && c.AIPolicy != "always" {
			continue
		}
		if !unreadOnly && c.LastMsgTS < cutoff {
			continue
		}
		msgs, err := a.GetMessages(ctx, c.AccountID, c.ChatJID, msgsPerChat, sinceHours)
		if err != nil || len(msgs) == 0 {
			if unreadOnly {
				msgs, err = a.GetMessages(ctx, c.AccountID, c.ChatJID, msgsPerChat, 0)
			}
			if err != nil || len(msgs) == 0 {
				continue
			}
		}
		digest = append(digest, DigestChat{
			AccountID:    c.AccountID,
			AccountLabel: c.AccountLabel,
			ChatJID:      c.ChatJID,
			ChatType:     c.ChatType,
			Title:        c.Name,
			Phone:        c.Phone,
			UnreadCount:  c.UnreadCount,
			IsMuted:      c.IsMuted,
			AIPolicy:     c.AIPolicy,
			LastMsgISO:   c.LastMsgISO,
			Messages:     msgs,
		})
		if len(digest) >= maxChats {
			break
		}
	}
	return digest, nil
}

func (a *Archive) LogConnEvent(ctx context.Context, accountID, eventType, detail string) {
	now := time.Now().UTC().Format(time.RFC3339)
	_, _ = a.db.ExecContext(ctx, `
		INSERT INTO wa_conn_events (account_id, event_type, detail, created_at)
		VALUES (?, ?, ?, ?)
	`, accountID, eventType, truncateRunes(detail, 300), now)
	// Keep log bounded to last 200 events per account.
	_, _ = a.db.ExecContext(ctx, `
		DELETE FROM wa_conn_events
		WHERE account_id = ? AND id NOT IN (
			SELECT id FROM wa_conn_events WHERE account_id = ? ORDER BY id DESC LIMIT 200
		)
	`, accountID, accountID)
}

func (a *Archive) RecentConnEvents(ctx context.Context, accountID string, limit int) ([]ConnEventRecord, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	var rows *sql.Rows
	var err error
	if accountID != "" && accountID != "all" {
		rows, err = a.db.QueryContext(ctx, `
			SELECT id, account_id, event_type, detail, created_at
			FROM wa_conn_events WHERE account_id = ? ORDER BY id DESC LIMIT ?
		`, accountID, limit)
	} else {
		rows, err = a.db.QueryContext(ctx, `
			SELECT id, account_id, event_type, detail, created_at
			FROM wa_conn_events ORDER BY id DESC LIMIT ?
		`, limit)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ConnEventRecord
	for rows.Next() {
		var r ConnEventRecord
		if err := rows.Scan(&r.ID, &r.AccountID, &r.EventType, &r.Detail, &r.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (a *Archive) WipeAccountArchive(ctx context.Context, accountID string) error {
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, stmt := range []string{
		`DELETE FROM wa_messages WHERE account_id = ?`,
		`DELETE FROM wa_chats WHERE account_id = ?`,
		`DELETE FROM wa_contacts WHERE account_id = ?`,
	} {
		if _, err := tx.ExecContext(ctx, stmt, accountID); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func InferChatType(jid string) string {
	switch {
	case strings.HasSuffix(jid, "@g.us"):
		return "group"
	case strings.HasSuffix(jid, "@newsletter"):
		return "newsletter"
	case strings.HasSuffix(jid, "@broadcast"):
		return "broadcast"
	default:
		return "dm"
	}
}

func stripJIDDomain(jid string) string {
	if idx := strings.Index(jid, "@"); idx > 0 {
		return jid[:idx]
	}
	return jid
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if s := strings.TrimSpace(v); s != "" {
			return s
		}
	}
	return ""
}

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max])
}

func buildSafeFTSQuery(q string) string {
	parts := strings.Fields(q)
	var tokens []string
	for _, p := range parts {
		clean := strings.ReplaceAll(p, `"`, "")
		clean = strings.TrimSpace(clean)
		if clean == "" {
			continue
		}
		tokens = append(tokens, `"`+clean+`"*`)
	}
	if len(tokens) == 0 {
		return `""`
	}
	return strings.Join(tokens, " AND ")
}
