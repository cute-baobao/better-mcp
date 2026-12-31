# Changelog

## 0.0.5

- Ordinary JSON calls settle with an empty 499 on client abort or shutdown. SSE closes and late tool values are discarded. Pass the tool signal downstream to cancel underlying work.
- Reject uploads over 4 MiB with 413 and release the source. Node keeps the socket available to deliver the response.
- Compare protocol behavior with the SDK, including scope failures and execution counts. Retain single-reply batch arrays and avoid exposing raw validation inputs.
- Add `npm run bench` for all six in-process measurements, three independent HTTP scenarios, optional baseline comparison and a 128 MiB container check. See the [benchmark guide](docs/guide.md).

## 0.0.4

- Reuse compiled tools, support pre-parsed JSON, defer loading the server SDK and verify application bundles.
