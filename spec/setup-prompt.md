# Setup prompt

This is the text the app shows under **"Send this to your agent"**. The user shares or copies it to their own agent, which builds the receiver. The app fills in the placeholders, and this file is the source of truth for the wording.

## Placeholders

| Placeholder | Filled with |
|---|---|
| `{{CONTRACT_URL}}` | The public URL of `spec/RECEIVER.md`. |

The prompt is the same for every user: it names no data types and no mode (decisions J2, J3).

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

You won't get a secret from me: my phone gives the receiver its secret
when I connect. Make a claim code as the contract says, and store it as a
platform secret named MINIMAL_SYNC_CLAIM_CODE.

I'll choose which data types to send on my phone after I connect, and I may
turn on more later, so store every type in the contract.

Before you hand it over, check the receiver against the contract's test
vectors and tell me the result.

When it's deployed, give me this link with the receiver's URL
(percent-encoded) and the claim code filled in, as a link I can tap:
minimalsync://connect?url=<receiver URL>&code=<claim code>
If you can show images, put a QR code of the same link under it, with the
line "On a computer? Scan this with your iPhone camera."

When I open the link, my phone claims the receiver with the code, then
checks it: first a ping with a wrong signature, which must be rejected, then
a real ping whose challenge must be echoed back. Only then does it send my
data.

When I tell you I've connected, check the receiver and tell me how many
samples it has stored for each type. Never show me the readings.
```

## Example (filled in)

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

You won't get a secret from me: my phone gives the receiver its secret
when I connect. Make a claim code as the contract says, and store it as a
platform secret named MINIMAL_SYNC_CLAIM_CODE.

I'll choose which data types to send on my phone after I connect, and I may
turn on more later, so store every type in the contract.

Before you hand it over, check the receiver against the contract's test
vectors and tell me the result.

When it's deployed, give me this link with the receiver's URL
(percent-encoded) and the claim code filled in, as a link I can tap:
minimalsync://connect?url=<receiver URL>&code=<claim code>
If you can show images, put a QR code of the same link under it, with the
line "On a computer? Scan this with your iPhone camera."

When I open the link, my phone claims the receiver with the code, then
checks it: first a ping with a wrong signature, which must be rejected, then
a real ping whose challenge must be echoed back. Only then does it send my
data.

When I tell you I've connected, check the receiver and tell me how many
samples it has stored for each type. Never show me the readings.
```

## Why it is worded this way

- **The contract link does the heavy lifting.** The prompt stays short, and it is the same for every user.
- **No types and no mode.** The user picks data types on the phone after connecting (decisions J2), and the mode is encrypted by default and can change later without re-pairing (J3). Receivers accept both modes, as the contract and its test vectors require.
- **"If you can't open links, ask me to paste it."** Some agents can't browse, and without this they would guess the contract.
- **"The platform I already use."** The receiver should live where the user's other projects live. The agent asks rather than picking one.
- **"Store every type in the contract."** The user picks types after the receiver is built, and can turn on more later without a new prompt. In the first hand-off test an agent planned a receiver for the one listed type only.
- **No secret in the prompt.** The phone gives the receiver its secret when the user connects (decisions J1), so no chat or agent log holds it, and the agent never has to put a pasted secret into the platform itself. In the second hand-off test an agent refused to, and left the user a manual step.
- **The link first, the QR code under it.** The agent can't tell where the user is. On a phone the link is tapped and a QR code is no use; on a computer the iPhone Camera app scans the QR code and opens the app (decisions J6). The line under the QR code tells the user which one is theirs. In the third hand-off test an agent on the phone showed a QR code the user couldn't scan.
- **Counts per type, never readings.** The user can confirm the data arrived without health readings appearing in the chat.
- **The pairing check is spelled out.** An agent that skips signature verification fails at pairing, and the prompt tells it so in advance.
- **The vector check is required before the link.** It catches crypto mistakes while the agent can still fix them, not on the user's phone.
