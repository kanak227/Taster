# Fixtures

Harmless test projects. **Do not install or run them on your own computer.** The thief fixtures open the files where real credentials live. They open the file and close it: they never read, print, save or send anything.

`packages/` holds the source of the fake packages. `npm run fixtures` packs them and rebuilds the lockfiles without running any of their code. None of them are published to npm.

`expected.json` lists the verdict each fixture must get. Never change it just to make a check pass.
