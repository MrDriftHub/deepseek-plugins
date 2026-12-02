> **Additional context needed**: audience knowledge and emotional state.

Rewrite unclear interface text so users understand the current action and outcome. Add a next step only when required by the workflow and allowed by the sibling UI standard; a content-load failure does not gain an extra action. Preserve factual meaning, product terminology, and brand voice.

## Audit the language

Read the entire interaction path, not isolated strings. Identify:

- ambiguous nouns, verbs, and actions;
- internal jargon or assumed knowledge;
- vague labels, outcomes, and system states;
- missing consequences, recovery, or timing;
- inconsistent terminology and capitalization;
- redundant headings, intros, helper text, and confirmations;
- text that breaks at realistic widths or in translation;
- tone that ignores stress, risk, success, or urgency.

Infer audience and task from product context and surrounding UI. Ask before changing factual claims, legal meaning, or a term that may be domain-specific.

## Set the message hierarchy

For each state, decide:

1. the one fact the user needs now;
2. whether the user needs to act next;
3. supporting context that changes the decision;
4. the appropriate tone for this moment.

Say each idea once. If the heading already explains the state, the introduction should add new information or disappear.

## Rewrite by function

### Actions and navigation

Visible buttons name the action with a familiar verb, such as Save, Install, or Delete. Place each button where its target is clear from the surrounding content. If its target is unclear, fix the grouping or placement instead of adding an object to the visible label. Repeated buttons still need a programmatic target association for screen readers and agents. Keep the same word for the same action throughout the product.

For destructive actions, state the target and material consequence in the confirmation content when confirmation is necessary. Keep the visible confirmation button to the action, such as Delete. Prefer undo when recovery is safe. Avoid ambiguous button labels such as `Yes`, `No`, `OK`, or `Submit`.

### Forms

Use persistent labels; placeholders are examples, not labels. Put format and eligibility requirements before submission. Explain why information is requested only when it is not obvious. Required and optional treatment should be consistent.

Validation names the specific problem without blaming the user. Add correction guidance only when the remedy is not evident. Keep necessary field requirements near the field and announce errors accessibly.

### Errors and permissions

When the current page remains usable, report an operation's result in a Toast. Prefer action plus result, such as `Saved` or `Install failed`; a known business refusal can be one short, accurate business statement. Review the existing copy instead of inheriting its style. Do not routinely append causes, advice, or retry instructions. Keep entered values and the original action available. Technical diagnostics belong in existing details or logs.

A page whose essential content cannot load needs persistent, brief feedback centered in the content region, after the skeleton stops. When only a local content area fails and the page remains usable, use a short Toast. Do not add retry controls or troubleshooting copy for a load failure.

Do not expose internal codes as the primary message. Do not promise a cause or resolution the system cannot know. Treat privacy, payment, deletion, access loss, and blocked work seriously; warmth is welcome, jokes are not.

### Loading, empty, and success states

For page or main-content loading, use a skeleton that follows the eventual content layout instead of a loading page, process text, or decorative animation. Reserve determinate progress for a separate long-running operation with measurable progress; never invent progress.

An empty state distinguishes first use, no results, filters, and permissions with only the information and action needed there. Content-load failure uses the brief centered message or Toast above, not an empty-state explanation.

Routine success uses a brief action-plus-result message, such as `Saved`. Mention a consequence only when it changes the user's next decision.

### Help and instructional text

Use helper text only for information needed to complete the task that the control and layout cannot convey. Put uncommon details in progressive disclosure or a keyboard-accessible tooltip. Link text must make sense out of context; icon-only controls need accessible names.

## Voice, accessibility, and localization

Voice stays consistent; tone adapts to the moment. Use plain language without flattening terminology the audience genuinely knows.

- Write complete translatable messages rather than concatenated fragments.
- Keep variables and numbers structured so translators can reorder them.
- Allow expansion instead of abbreviating prematurely.
- Make alt text convey the image's information; use empty alt for decoration.
- Keep screen-reader names aligned with visible labels and outcomes.
- Do not rely on punctuation, color, or iconography to carry the message alone.

Maintain a short terminology glossary when inconsistency spans the product. Do not vary words for literary effect in an interface.

## Verify

Read the flow in context and test:

- comprehension without hidden product knowledge;
- accurate, brief operation feedback and necessary recovery for blocking states;
- factual accuracy and consistent terminology;
- scanability at target widths and 200% zoom;
- long names, localization expansion, pluralization, and dynamic values;
- accessible names and announced state changes;
- tone appropriate to consequence and emotional context.

The final copy is as short as it can be without removing information required to complete the task.

When the language reads cleanly, hand off to `$impeccable polish` for the final pass.
