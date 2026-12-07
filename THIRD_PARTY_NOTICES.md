# Third-Party Notices

`dsh-share` uses [fflate](https://github.com/101arrowz/fflate) (MIT License) for streaming ZIP archive
compression and in-memory ZIP archive inspection/extraction.

The session log ZIP layout (`session.v4.jsonl`, `subagents/<id>/session.v4.jsonl`,
`media/<attachmentId>.<ext>`, `files/<prefix>/<digest>/<name>`) is compatible with
DeepSeek Harness's native `@deepseek-ai/dsh-session-log-export` format.

Dependencies retain their respective licenses. React and `@deepseek-ai/dsh-client-ui-primitives`
are supplied by the DeepSeek Harness client at runtime; this plugin does not distribute duplicate
frontend runtimes.
