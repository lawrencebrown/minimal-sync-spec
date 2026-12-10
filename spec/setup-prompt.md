# Setup prompt

This is the text the app shows under **"Send this to your agent"**. The user shares or copies it to their own agent, which builds the receiver. The app fills in the placeholders, and this file is the source of truth for the wording.

## Placeholders

| Placeholder | Filled with |
|---|---|
| `{{CONTRACT_URL}}` | The public URL of `spec/RECEIVER.md`. |
| `{{SECRET}}` | The user's secret, `ms_` + 43 characters. |
| `{{MODE_LINE}}` | One of the two mode lines below. |
| `{{TYPES}}` | The enabled `type` names, comma-separated, in the order of the data types table. |

Mode lines:
- Encrypted: `Mode: encrypted. Every request is signed and its body is encrypted.`
- Signed only: `Mode: signed only. Every request is signed, but the body is plain JSON.`

## Template

```text
I want to receive my Apple Health data from the Minimal Sync iPhone app.

Please build and deploy a small HTTPS endpoint (a "receiver") that follows
the Minimal Sync receiver contract:
{{CONTRACT_URL}}
Read the whole contract before you start. If you can't open links, ask me
to paste it.

Deploy it on the platform I already use for my projects. If you don't know
which one that is, ask me. Store the data somewhere I can use it later, and
tell me where.

My secret is below. Store it as a platform secret or environment variable
named MINIMAL_SYNC_SECRET. Never put it in code, logs, URLs or git.
{{SECRET}}

{{MODE_LINE}}
Data types I've turned on: {{TYPES}}
I may turn on more types later, so store every type in the contract.

Before you hand it over, check the receiver against the contract's test
vectors and tell me the result.

When it's deployed, give me this link with the receiver's URL filled in
(percent-encoded), and show it as a QR code too if you can:
minimalsync://connect?url=<receiver URL>

When I open the link, my phone checks the receiver: first it sends a ping
with a wrong signature, which must be rejected, then a real ping whose
challenge must be echoed back. Only then does it send my data.
```

## Example (filled in)

The secret below is the public test secret. A real prompt carries the user's own secret.

```text
I want to receive my Apple Health data from the Minimal Sync iPhone app.

Please build and deploy a small HTTPS endpoint (a "receiver") that follows
the Minimal Sync receiver contract:
https://example.com/minimal-sync/spec/RECEIVER.md
Read the whole contract before you start. If you can't open links, ask me
to paste it.

Deploy it on the platform I already use for my projects. If you don't know
which one that is, ask me. Store the data somewhere I can use it later, and
tell me where.

My secret is below. Store it as a platform secret or environment variable
named MINIMAL_SYNC_SECRET. Never put it in code, logs, URLs or git.
ms_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8

Mode: encrypted. Every request is signed and its body is encrypted.
Data types I've turned on: bodyMass, bodyFatPercentage, workout
I may turn on more types later, so store every type in the contract.

Before you hand it over, check the receiver against the contract's test
vectors and tell me the result.

When it's deployed, give me this link with the receiver's URL filled in
(percent-encoded), and show it as a QR code too if you can:
minimalsync://connect?url=<receiver URL>

When I open the link, my phone checks the receiver: first it sends a ping
with a wrong signature, which must be rejected, then a real ping whose
challenge must be echoed back. Only then does it send my data.
```

## Why it is worded this way

- **The contract link does the heavy lifting.** The prompt stays short and only says what is particular to this user: the secret, the mode and the types.
- **"If you can't open links, ask me to paste it."** Some agents can't browse, and without this they would guess the contract.
- **"The platform I already use."** The receiver should live where the user's other projects live. The agent asks rather than picking one.
- **"Store every type in the contract."** The user can turn on more types later without a new prompt. In the first hand-off test an agent planned a receiver for the one listed type only.
- **The pairing check is spelled out.** An agent that skips signature verification fails at pairing, and the prompt tells it so in advance.
- **The vector check is required before the link.** It catches crypto mistakes while the agent can still fix them, not on the user's phone.
