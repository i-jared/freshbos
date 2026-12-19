import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { useAgentSession } from "../lib/agent";

/**
 * The obsidian ask box: a question typed here goes to the assistant, which opens beside the page
 * with the answer. `suggestions` are one-click questions that suit the page it sits on.
 */
export function AskComposer({
  placeholder = "Ask the ledger anything",
  suggestions = [],
}: {
  placeholder?: string;
  suggestions?: string[];
}) {
  const agent = useAgentSession();
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  if (!agent) return null;

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const text = draft.trim();
    if (!text) return;
    agent.ask(text);
    setDraft("");
    if (inputRef.current) inputRef.current.style.height = "";
  };

  return (
    <form className="ask-composer" onSubmit={submit}>
      <div className="ask-composer-row">
        <span className="ask-prompt" aria-hidden="true">
          ›
        </span>
        <textarea
          ref={inputRef}
          rows={1}
          aria-label="Ask the ledger"
          placeholder={placeholder}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            // Grow with the question, up to the CSS max-height.
            e.target.style.height = "";
            e.target.style.height = `${e.target.scrollHeight}px`;
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <button type="submit" className="ask-submit" disabled={!draft.trim()}>
          Ask ↵
        </button>
      </div>
      {suggestions.length > 0 ? (
        <div className="ask-suggestions">
          {suggestions.map((q) => (
            <button key={q} type="button" className="ask-suggestion" onClick={() => agent.ask(q)}>
              {q}
            </button>
          ))}
        </div>
      ) : null}
    </form>
  );
}
