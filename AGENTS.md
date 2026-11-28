# Project Guidance

## Orientation

- Read [README.md](README.md) for the project overview and planning context.
- Read [docs/design.md](docs/design.md) for project goals, architectural direction, constraints, and open decisions.
- Keep this file focused on working guidance. Document goals and architecture in the design artifact, and document each independent implementation separately.

## Working Conventions

- Keep changes focused on the requested scope and consistent with the documented design.
- Write repository text files as UTF-8 without a BOM and with LF line endings, including when using shell commands to write files.
- Distinguish planned behavior, validated behavior, and unresolved decisions. Do not present proposals or estimates as verified facts.
- Prefer simple, reproducible configuration and use OpenTofu for infrastructure as code, following the documented design.
- Write application and automation code in Node.js. Use the configuration languages required by infrastructure and runtime tools where appropriate.
- Use `infrastructure/` for provisioning and VM configuration, `src/` for application and service code, and `docs/` for design and implementation documentation.
- Keep implementation-specific setup, commands, dependencies, deployment instructions, and verification results with the corresponding implementation documentation.
- Update affected documentation when behavior or architectural decisions change.
- Write shared documentation as reusable preconditions, assumptions, and instructions. Keep account-specific deployment status and personal setup history out of repository files.

## Data and Access

- Preserve persistent game data during infrastructure and application changes.
- Keep credentials, Foundry license information, private game content, and secrets out of source files and logs. Use placeholders in examples.
- Apply least-privilege access and preserve the documented separation between public availability checks and authenticated startup.
- Identify effects on running sessions, persistent storage, access, and ongoing cloud costs before changing deployed resources.

## Verification

- Run checks appropriate to the files and behavior changed. Document the commands and results.
- Do not invent build or test commands; use the tooling established by the implementation being changed.
- Distinguish local validation from deployment validation, and report any checks that could not be performed.

## Communication

- Never apologize to this user. Acknowledge errors with concrete facts and corrective action.
