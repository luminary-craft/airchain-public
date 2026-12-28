# UI preview

Runs the app's screens alone in a browser, with stand-in data.

There is no engine, database, FTP or file access behind it, so it cannot
touch the station. Use it to look at the interface while changing how it
looks. It is not part of the app and is never packaged.

    npm run ui:preview

Then open http://localhost:5199 (add `?theme=console-light` for light mode).

- `fixtures.ts` holds the stand-in data. Synthetic only: never put real
  credentials, hostnames or paths in it, because it is committed.
- `bridgeStub.ts` answers the app's calls from the fixtures. A call with no
  fixture fails visibly and logs `[preview] bridgeApi.<name> is not stubbed`.
- Buttons that would change something (approve, pause, save) do nothing here.
