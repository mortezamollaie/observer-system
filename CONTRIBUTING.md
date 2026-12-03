# Contributing to Observer

Thanks for helping improve Observer. Bug reports, fixes and new features are all welcome.

## Reporting bugs and ideas

Open an issue with what you expected, what happened, and the steps to reproduce it. Leave out secrets, server addresses and other private data. Report security problems privately as described in [SECURITY.md](SECURITY.md).

## Development setup

Follow **Quick start** and **Development** in the [README](README.md). The backend layers and where new code belongs are described in [backend/README.md](backend/README.md).

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Keep each pull request focused on one change.
3. Add or update tests for backend changes, and make sure these pass:

   ```bash
   cd backend
   python -m unittest discover -s tests
   ruff check app tests
   ```

4. Make sure the frontend still builds with `npm run build` in `frontend/`.
5. Update the README when behavior or configuration changes.

### Commit messages

Use a single-line [Conventional Commit](https://www.conventionalcommits.org/) with a scope, in lowercase imperative mood and without a trailing period:

```text
fix(backups): keep the plan timer when a plan is edited
feat(servers): add a disk usage chart
```

Common types are `feat`, `fix`, `refactor`, `perf`, `docs`, `test`, `build`, `ci` and `chore`.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
