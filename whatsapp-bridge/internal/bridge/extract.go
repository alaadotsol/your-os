package bridge

import (
	"fmt"
	"strings"

	"go.mau.fi/whatsmeow/proto/waE2E"
)

type ExtractedMessage struct {
	MsgType       string
	Body          string
	MediaType     string
	QuotedID      string
	QuotedPreview string
	IsEdited      bool
	TargetMsgID   string
	Skip          bool
	AudioSeconds  uint32
	AudioMime     string
	IsVoiceNote   bool
	IsForwarded   bool
	AudioMsg      *waE2E.AudioMessage
}

func unwrapMessage(msg *waE2E.Message) *waE2E.Message {
	for i := 0; i < 6 && msg != nil; i++ {
		switch {
		case msg.GetEphemeralMessage() != nil && msg.GetEphemeralMessage().GetMessage() != nil:
			msg = msg.GetEphemeralMessage().GetMessage()
		case msg.GetViewOnceMessage() != nil && msg.GetViewOnceMessage().GetMessage() != nil:
			msg = msg.GetViewOnceMessage().GetMessage()
		case msg.GetViewOnceMessageV2() != nil && msg.GetViewOnceMessageV2().GetMessage() != nil:
			msg = msg.GetViewOnceMessageV2().GetMessage()
		case msg.GetViewOnceMessageV2Extension() != nil && msg.GetViewOnceMessageV2Extension().GetMessage() != nil:
			msg = msg.GetViewOnceMessageV2Extension().GetMessage()
		case msg.GetDocumentWithCaptionMessage() != nil && msg.GetDocumentWithCaptionMessage().GetMessage() != nil:
			msg = msg.GetDocumentWithCaptionMessage().GetMessage()
		case msg.GetEditedMessage() != nil && msg.GetEditedMessage().GetMessage() != nil:
			msg = msg.GetEditedMessage().GetMessage()
		default:
			return msg
		}
	}
	return msg
}

func extractContextInfo(ci *waE2E.ContextInfo) (quotedID, quotedPreview string) {
	if ci == nil {
		return "", ""
	}
	quotedID = ci.GetStanzaID()
	if qm := ci.GetQuotedMessage(); qm != nil {
		sub := ExtractMessageContent(qm)
		quotedPreview = strings.TrimSpace(sub.Body)
		if len([]rune(quotedPreview)) > 160 {
			quotedPreview = string([]rune(quotedPreview)[:160])
		}
	}
	return quotedID, quotedPreview
}

func ExtractMessageContent(raw *waE2E.Message) ExtractedMessage {
	if raw == nil {
		return ExtractedMessage{Skip: true}
	}
	msg := unwrapMessage(raw)
	if msg == nil {
		return ExtractedMessage{Skip: true}
	}

	// Protocol messages (edits, revokes, history notifications, etc.)
	if pm := msg.GetProtocolMessage(); pm != nil {
		switch pm.GetType() {
		case waE2E.ProtocolMessage_MESSAGE_EDIT:
			if pm.GetEditedMessage() != nil {
				edited := ExtractMessageContent(pm.GetEditedMessage())
				edited.IsEdited = true
				if pm.GetKey() != nil {
					edited.TargetMsgID = pm.GetKey().GetID()
				}
				return edited
			}
			return ExtractedMessage{Skip: true}
		case waE2E.ProtocolMessage_REVOKE:
			targetID := ""
			if pm.GetKey() != nil {
				targetID = pm.GetKey().GetID()
			}
			return ExtractedMessage{
				MsgType:     "revoked",
				Body:        "[Message deleted]",
				TargetMsgID: targetID,
				IsEdited:    true,
			}
		default:
			return ExtractedMessage{Skip: true}
		}
	}

	if txt := strings.TrimSpace(msg.GetConversation()); txt != "" {
		return ExtractedMessage{MsgType: "text", Body: txt}
	}

	if ext := msg.GetExtendedTextMessage(); ext != nil {
		qid, qprev := extractContextInfo(ext.GetContextInfo())
		txt := strings.TrimSpace(ext.GetText())
		if txt == "" {
			txt = strings.TrimSpace(ext.GetTitle())
		}
		if txt == "" {
			return ExtractedMessage{Skip: true}
		}
		return ExtractedMessage{
			MsgType:       "text",
			Body:          txt,
			QuotedID:      qid,
			QuotedPreview: qprev,
		}
	}

	if img := msg.GetImageMessage(); img != nil {
		qid, qprev := extractContextInfo(img.GetContextInfo())
		capText := strings.TrimSpace(img.GetCaption())
		body := "[Image]"
		if capText != "" {
			body = "[Image] " + capText
		}
		return ExtractedMessage{
			MsgType:       "image",
			MediaType:     "image",
			Body:          body,
			QuotedID:      qid,
			QuotedPreview: qprev,
		}
	}

	if vid := msg.GetVideoMessage(); vid != nil {
		qid, qprev := extractContextInfo(vid.GetContextInfo())
		capText := strings.TrimSpace(vid.GetCaption())
		label := "[Video]"
		if vid.GetGifPlayback() {
			label = "[GIF]"
		}
		body := label
		if capText != "" {
			body = label + " " + capText
		}
		return ExtractedMessage{
			MsgType:       "video",
			MediaType:     "video",
			Body:          body,
			QuotedID:      qid,
			QuotedPreview: qprev,
		}
	}

	if aud := msg.GetAudioMessage(); aud != nil {
		ci := aud.GetContextInfo()
		qid, qprev := extractContextInfo(ci)
		secs := aud.GetSeconds()
		isFwd := ci != nil && (ci.GetIsForwarded() || ci.GetForwardingScore() > 0)
		label := "[Audio]"
		if aud.GetPTT() {
			label = "[Voice note]"
		}
		if secs > 0 {
			label = fmt.Sprintf("%s (%ds)", label, secs)
		}
		return ExtractedMessage{
			MsgType:       "audio",
			MediaType:     "audio",
			Body:          label,
			QuotedID:      qid,
			QuotedPreview: qprev,
			AudioSeconds:  secs,
			AudioMime:     strings.TrimSpace(aud.GetMimetype()),
			IsVoiceNote:   aud.GetPTT(),
			IsForwarded:   isFwd,
			AudioMsg:      aud,
		}
	}

	if doc := msg.GetDocumentMessage(); doc != nil {
		qid, qprev := extractContextInfo(doc.GetContextInfo())
		fileName := strings.TrimSpace(doc.GetFileName())
		if fileName == "" {
			fileName = strings.TrimSpace(doc.GetTitle())
		}
		body := "[Document]"
		if fileName != "" {
			body = fmt.Sprintf("[Document: %s]", fileName)
		}
		if capText := strings.TrimSpace(doc.GetCaption()); capText != "" {
			body += " " + capText
		}
		return ExtractedMessage{
			MsgType:       "document",
			MediaType:     "document",
			Body:          body,
			QuotedID:      qid,
			QuotedPreview: qprev,
		}
	}

	if st := msg.GetStickerMessage(); st != nil {
		qid, qprev := extractContextInfo(st.GetContextInfo())
		return ExtractedMessage{
			MsgType:       "sticker",
			MediaType:     "sticker",
			Body:          "[Sticker]",
			QuotedID:      qid,
			QuotedPreview: qprev,
		}
	}

	if loc := msg.GetLocationMessage(); loc != nil {
		name := strings.TrimSpace(loc.GetName())
		addr := strings.TrimSpace(loc.GetAddress())
		label := "[Location]"
		if name != "" {
			label += " " + name
		}
		if addr != "" {
			label += " (" + addr + ")"
		}
		return ExtractedMessage{MsgType: "location", Body: label}
	}

	if c := msg.GetContactMessage(); c != nil {
		name := strings.TrimSpace(c.GetDisplayName())
		if name == "" {
			name = "Contact"
		}
		return ExtractedMessage{MsgType: "contact", Body: fmt.Sprintf("[Contact: %s]", name)}
	}

	if ca := msg.GetContactsArrayMessage(); ca != nil {
		return ExtractedMessage{
			MsgType: "contact",
			Body:    fmt.Sprintf("[Contacts: %d shared]", len(ca.GetContacts())),
		}
	}

	if poll := msg.GetPollCreationMessage(); poll != nil {
		return ExtractedMessage{
			MsgType: "poll",
			Body:    fmt.Sprintf("[Poll] %s", strings.TrimSpace(poll.GetName())),
		}
	}
	if poll3 := msg.GetPollCreationMessageV3(); poll3 != nil {
		return ExtractedMessage{
			MsgType: "poll",
			Body:    fmt.Sprintf("[Poll] %s", strings.TrimSpace(poll3.GetName())),
		}
	}

	if react := msg.GetReactionMessage(); react != nil {
		emoji := strings.TrimSpace(react.GetText())
		if emoji == "" {
			return ExtractedMessage{Skip: true}
		}
		target := ""
		if react.GetKey() != nil {
			target = react.GetKey().GetID()
		}
		return ExtractedMessage{
			MsgType:  "reaction",
			Body:     fmt.Sprintf("[Reaction %s]", emoji),
			QuotedID: target,
		}
	}

	return ExtractedMessage{Skip: true}
}
