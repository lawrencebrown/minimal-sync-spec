# Minimal Sync receiver contract

Minimal Sync is an iPhone app that sends the Apple Health data a user chooses to an HTTPS endpoint (a "receiver") that the user's own agent builds. This repo holds everything a receiver needs. The app itself, and a small test receiver, are in [minimal-sync](https://github.com/lawrencebrown/minimal-sync).

- [`spec/RECEIVER.md`](spec/RECEIVER.md): the receiver contract. Start here.
- [`spec/schema.json`](spec/schema.json): JSON Schema for the payload and the encrypted envelope.
- [`spec/vectors/`](spec/vectors/): test vectors, with their format.
- [`tools/vectors/`](tools/vectors/): a checker that sends every test case to a running receiver. Node 22.18 or later, no dependencies: `node tools/vectors/check.ts http://localhost:8787/`
- [`spec/llms.txt`](spec/llms.txt): an index for agents.

The secret in the test vectors is public test data. Never use it for real data.
