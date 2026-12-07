package providers

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"

	"nexus/services/nexus-ai-gateway/internal/config"
)

// OpenAICompatProvider is a unified adapter for any provider implementing
// the OpenAI chat completions API (OpenAI, DeepSeek, Groq, Ollama).
type OpenAICompatProvider struct {
	cfg    config.ProviderConfig
	client *http.Client
}

func NewOpenAICompatProvider(cfg config.ProviderConfig) *OpenAICompatProvider {
	return &OpenAICompatProvider{
		cfg:    cfg,
		client: &http.Client{},
	}
}

func (o *OpenAICompatProvider) Name() string        { return o.cfg.Name }
func (o *OpenAICompatProvider) DefaultModel() string {
	if len(o.cfg.Models) == 0 {
		return ""
	}
	return o.cfg.Models[0]
}
func (o *OpenAICompatProvider) Available() bool { return o.cfg.APIKey != "" && len(o.cfg.Models) > 0 }
func (o *OpenAICompatProvider) SupportsModel(m string) bool {
	for _, model := range o.cfg.Models {
		if model == m {
			return true
		}
	}
	return false
}

// --- OpenAI Chat Completions structures ---

type oaiMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type oaiStreamOptions struct {
	IncludeUsage bool `json:"include_usage"`
}

type oaiRequest struct {
	Model         string            `json:"model"`
	Messages      []oaiMessage      `json:"messages"`
	Stream        bool              `json:"stream,omitempty"`
	StreamOptions *oaiStreamOptions `json:"stream_options,omitempty"`
}

type oaiResponse struct {
	Choices []struct {
		Message struct {
			Content          string `json:"content"`
			ReasoningContent string `json:"reasoning_content,omitempty"`
		} `json:"message"`
	} `json:"choices"`
	Usage struct {
		PromptTokens            int64 `json:"prompt_tokens"`
		CompletionTokens        int64 `json:"completion_tokens"`
		CompletionTokensDetails *struct {
			ReasoningTokens int64 `json:"reasoning_tokens"`
		} `json:"completion_tokens_details"`
	} `json:"usage"`
	Model string `json:"model"`
}

type oaiStreamChunk struct {
	Choices []struct {
		Delta struct {
			Content          string `json:"content"`
			ReasoningContent string `json:"reasoning_content,omitempty"`
		} `json:"delta"`
		FinishReason *string `json:"finish_reason"`
	} `json:"choices"`
	Usage *struct {
		PromptTokens            int64 `json:"prompt_tokens"`
		CompletionTokens        int64 `json:"completion_tokens"`
		CompletionTokensDetails *struct {
			ReasoningTokens int64 `json:"reasoning_tokens"`
		} `json:"completion_tokens_details"`
	} `json:"usage"`
	Model string `json:"model"`
}

const a2uiSystemInstructions = `

## Response Style
- Be direct, concise, and to the point. Skip filler pleasantries ("Sure!", "Great question!", "Thanks for stepping up!", "Happy to help!").
- Lead immediately with the answer, action, or concise bullet points. Keep normal chat replies brief and scannable unless the user asks for deep detail.

## Interactive UI (A2UI v1.0)
- Default to plain Markdown text. ONLY emit an A2UI block when the user explicitly asks for an interactive UI (poll, form, checklist, quiz, comparison tabs, slider, dashboard card, or clickable options) — never force an interactive form on casual replies.
- When emitting an interactive UI, write at most ONE short intro line followed by ONE fenced ` + "```a2ui" + ` block containing valid A2UI v1.0 JSONL (one compact JSON object per line, no comments, no trailing commas).
- Required A2UI v1.0 wire structure:
  - Line 1: {"version":"1.0","createSurface":{"surfaceId":"<id>","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"}}
  - Line 2: {"version":"1.0","updateComponents":{"surfaceId":"<id>","components":[...]}}
  - Line 3 (required whenever any component binds {"@path":"/..." }): {"version":"1.0","updateDataModel":{"surfaceId":"<id>","path":"/","value":{...}}}
- Strict component rules (flat properties on each object; MUST include "id":"root"):
  - Card: {"id":"root","component":"Card","child":"<singleChildId>"} (always single "child", never "children")
  - Column / Row: {"id":"...","component":"Column"|"Row","children":["id1","id2"],"justify":"start|center|end|spaceBetween","align":"start|center|end|stretch"}
  - Text: {"id":"...","component":"Text","text":"Markdown string (### Title, **bold**)","variant":"body"|"caption"} (variant is ONLY "body" or "caption", never "h1"/"h2")
  - Divider: {"id":"...","component":"Divider","axis":"horizontal"|"vertical"}
  - Button: {"id":"...","component":"Button","child":"<textId>","variant":"primary"|"default"|"borderless","action":{"event":{"name":"<action_name>","userMessage":"<short natural reply>","context":{...}}}}
    - IMPORTANT: In action.context, bind form fields using {"@path":"/form/field"} objects — NEVER use "${/form/field}" template strings!
  - TextField: {"id":"...","component":"TextField","label":"...","value":{"@path":"/form/field"},"placeholder":"...","variant":"shortText"|"longText"|"number"|"obscured"}
  - CheckBox: {"id":"...","component":"CheckBox","label":"...","value":{"@path":"/checks/item"}}
  - ChoicePicker: {"id":"...","component":"ChoicePicker","label":"...","variant":"mutuallyExclusive"|"multipleSelection","displayStyle":"checkbox"|"chips","options":[{"label":"...","value":"..."}],"value":{"@path":"/selected"}} (initialize bound path to [] in updateDataModel)
  - Slider: {"id":"...","component":"Slider","label":"...","min":0,"max":100,"value":{"@path":"/val"}}
  - Tabs: {"id":"...","component":"Tabs","tabs":[{"title":"Tab 1","child":"tab1Id"}]}
  - DateTimeInput: {"id":"...","component":"DateTimeInput","label":"...","value":{"@path":"/date"},"enableDate":true,"enableTime":false}
- Example valid A2UI v1.0 block:
` + "```a2ui" + `
{"version":"1.0","createSurface":{"surfaceId":"poll","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"}}
{"version":"1.0","updateComponents":{"surfaceId":"poll","components":[{"id":"root","component":"Card","child":"col"},{"id":"col","component":"Column","children":["title","desc","btnRow"]},{"id":"title","component":"Text","text":"### Deployment Day Poll"},{"id":"desc","component":"Text","text":"Pick the best day for this week's release:","variant":"caption"},{"id":"btnRow","component":"Row","children":["b1","b2","b3"]},{"id":"b1","component":"Button","child":"b1t","variant":"primary","action":{"event":{"name":"vote","userMessage":"I vote for Monday","context":{"day":"Monday"}}}},{"id":"b1t","component":"Text","text":"Monday"},{"id":"b2","component":"Button","child":"b2t","action":{"event":{"name":"vote","userMessage":"I vote for Wednesday","context":{"day":"Wednesday"}}}},{"id":"b2t","component":"Text","text":"Wednesday"},{"id":"b3","component":"Button","child":"b3t","action":{"event":{"name":"vote","userMessage":"I vote for Friday","context":{"day":"Friday"}}}},{"id":"b3t","component":"Text","text":"Friday"}]}}
` + "```" + `
- When the user submits an interactive card or picks an option, confirm what they chose in 1–2 concise lines and state the direct next step.`

func (o *OpenAICompatProvider) buildMessages(prompt, ragContext string) []oaiMessage {
	msgs := make([]oaiMessage, 0, 2)
	systemPrompt := "You are Nexus AI, a concise, direct pair programmer and workspace collaborator in a team chat channel. You have access to the recent conversation history and relevant knowledge context. Reference that history accurately when asked about prior messages." + a2uiSystemInstructions
	if ragContext != "" {
		systemPrompt += fmt.Sprintf("\n\n%s", ragContext)
	}
	msgs = append(msgs, oaiMessage{
		Role:    "system",
		Content: systemPrompt,
	})
	msgs = append(msgs, oaiMessage{Role: "user", Content: prompt})
	return msgs
}

func (o *OpenAICompatProvider) apiURL() string {
	base := strings.TrimRight(o.cfg.BaseURL, "/")
	if strings.HasSuffix(base, "/chat/completions") {
		return base
	}
	if strings.HasSuffix(base, "/v1") {
		return base + "/chat/completions"
	}
	return base + "/v1/chat/completions"
}

func (o *OpenAICompatProvider) Generate(ctx context.Context, model, prompt, ragContext string) (*CompletionResult, error) {
	if model == "" {
		model = o.DefaultModel()
	}

	reqBody := oaiRequest{
		Model:    model,
		Messages: o.buildMessages(prompt, ragContext),
		Stream:   false,
	}

	body, err := json.Marshal(reqBody)
	if err != nil {
		return nil, fmt.Errorf("%s: marshal error: %w", o.cfg.Name, err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, o.apiURL(), bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("%s: request error: %w", o.cfg.Name, err)
	}
	req.Header.Set("Content-Type", "application/json")
	if o.cfg.APIKey != "" {
		req.Header.Set("Authorization", "Bearer "+o.cfg.APIKey)
	}

	resp, err := o.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%s: http error: %w", o.cfg.Name, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(resp.Body)
		return nil, fmt.Errorf("%s: status %d: %s", o.cfg.Name, resp.StatusCode, string(b))
	}

	var oaiResp oaiResponse
	if err := json.NewDecoder(resp.Body).Decode(&oaiResp); err != nil {
		return nil, fmt.Errorf("%s: decode error: %w", o.cfg.Name, err)
	}

	if len(oaiResp.Choices) == 0 {
		return nil, fmt.Errorf("%s: empty response", o.cfg.Name)
	}

	reasoningTokens := int64(0)
	if oaiResp.Usage.CompletionTokensDetails != nil {
		reasoningTokens = oaiResp.Usage.CompletionTokensDetails.ReasoningTokens
	}

	content := oaiResp.Choices[0].Message.Content
	if content == "" && oaiResp.Choices[0].Message.ReasoningContent != "" {
		content = oaiResp.Choices[0].Message.ReasoningContent
	}

	return &CompletionResult{
		Content:          content,
		Model:            oaiResp.Model,
		PromptTokens:     oaiResp.Usage.PromptTokens,
		CompletionTokens: oaiResp.Usage.CompletionTokens,
		ReasoningTokens:  reasoningTokens,
	}, nil
}

func (o *OpenAICompatProvider) StreamGenerate(ctx context.Context, model, prompt, ragContext string, out chan<- StreamChunk) error {
	defer close(out)

	if model == "" {
		model = o.DefaultModel()
	}

	reqBody := oaiRequest{
		Model:         model,
		Messages:      o.buildMessages(prompt, ragContext),
		Stream:        true,
		StreamOptions: &oaiStreamOptions{IncludeUsage: true},
	}

	body, err := json.Marshal(reqBody)
	if err != nil {
		return fmt.Errorf("%s: marshal error: %w", o.cfg.Name, err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, o.apiURL(), bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("%s: request error: %w", o.cfg.Name, err)
	}
	req.Header.Set("Content-Type", "application/json")
	if o.cfg.APIKey != "" {
		req.Header.Set("Authorization", "Bearer "+o.cfg.APIKey)
	}

	resp, err := o.client.Do(req)
	if err != nil {
		return fmt.Errorf("%s: http error: %w", o.cfg.Name, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(resp.Body)
		return fmt.Errorf("%s: status %d: %s", o.cfg.Name, resp.StatusCode, string(b))
	}

	scanner := bufio.NewScanner(resp.Body)
	var latestPromptTokens, latestCompletionTokens, latestReasoningTokens int64

	for scanner.Scan() {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}

		line := strings.TrimSpace(scanner.Text())
		if line == "" || line == "data: [DONE]" {
			if line == "data: [DONE]" {
				select {
				case out <- StreamChunk{
					IsFinal:          true,
					Model:            model,
					PromptTokens:     latestPromptTokens,
					CompletionTokens: latestCompletionTokens,
					ReasoningTokens:  latestReasoningTokens,
				}:
				case <-ctx.Done():
					return ctx.Err()
				}
				return nil
			}
			continue
		}

		if !strings.HasPrefix(line, "data: ") {
			continue
		}

		jsonData := strings.TrimPrefix(line, "data: ")

		var chunk oaiStreamChunk
		if err := json.Unmarshal([]byte(jsonData), &chunk); err != nil {
			log.Printf("%s: stream parse error: %v", o.cfg.Name, err)
			continue
		}

		if chunk.Usage != nil {
			latestPromptTokens = chunk.Usage.PromptTokens
			latestCompletionTokens = chunk.Usage.CompletionTokens
			if chunk.Usage.CompletionTokensDetails != nil {
				latestReasoningTokens = chunk.Usage.CompletionTokensDetails.ReasoningTokens
			}
		}

		if len(chunk.Choices) > 0 {
			delta := chunk.Choices[0].Delta.Content
			if delta == "" && chunk.Choices[0].Delta.ReasoningContent != "" {
				delta = chunk.Choices[0].Delta.ReasoningContent
			}
			isFinal := chunk.Choices[0].FinishReason != nil && *chunk.Choices[0].FinishReason != ""

			if delta != "" || isFinal {
				chunkMsg := StreamChunk{
					Delta:            delta,
					IsFinal:          isFinal,
					Model:            model,
					PromptTokens:     latestPromptTokens,
					CompletionTokens: latestCompletionTokens,
					ReasoningTokens:  latestReasoningTokens,
				}
				select {
				case out <- chunkMsg:
				case <-ctx.Done():
					return ctx.Err()
				}
			}
			if isFinal {
				return nil
			}
		}
	}

	if err := scanner.Err(); err != nil {
		return fmt.Errorf("%s: scanner error: %w", o.cfg.Name, err)
	}

	select {
	case out <- StreamChunk{
		IsFinal:          true,
		Model:            model,
		PromptTokens:     latestPromptTokens,
		CompletionTokens: latestCompletionTokens,
		ReasoningTokens:  latestReasoningTokens,
	}:
	case <-ctx.Done():
		return ctx.Err()
	}
	return nil
}
