# Contributing to TripFareLens

Two personal branches, one shared `main`:

- **Abhijit** works on `abhijit`.
- **Alok** works on `alok`.

## Everyday flow

1. `git checkout <your-branch>` and `git pull origin main` to start from the latest merged work.
2. Make your change. Run `npm run check` (tests + release checks) before committing.
3. `git push`. GitHub then automatically:
   - runs the tests and release checks, and
   - opens a pull request into `main` (or adds your commits to the one already open) and asks the other person to review.
4. The other person reviews. Merge when the checks are green.
5. After a merge, both of us run `git pull origin main` on our own branch.

## Rules of thumb

- Don't push directly to `main`; always go through the pull request.
- Never commit `.env` or API keys. Share keys privately; each of us keeps our own `.env`.
- Keep pull requests small and focused: one feature or fix at a time is easier to review.
