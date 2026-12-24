# AGENTS.md

## Commands & Environment
<!-- Replace each entry below with verified commands for this repository, or mark as N/A. -->
- **Start Auxiliary Services:** `TBD`
- **Lint / Format:** `TBD`
- **Unit & Integration Tests:** `TBD`
- **E2E Tests:** `TBD`


## Coding Standards
- **Architecture and Control Flow:** Follow high cohesion and low coupling. Prioritize linear control flow and avoid deeply nested structures.
- **Interfaces and Parameters:** Pass state and dependencies explicitly as parameters; avoid hidden globals or implicit side effects. Set default values only at user-facing external interfaces.
- **Code Quality and Static Constraints:** Keep code self-explanatory. Do not write documentation or explanatory comments. Retain only a small number of comments that clarify design rationale (Why). Use static analysis tools (Lint) instead of relying on manual conventions.
- **Testing Strategy:** Avoid mocking away the behavior under test.
  - **Unit Tests:** Test pure functions and isolated domain logic without starting infrastructure.
  - **Integration Tests:** Use real internal modules and local auxiliary services (e.g., database, Redis, message broker) when verifying service or I/O boundaries.
  - **External APIs:** Stub or record third-party network boundaries (e.g., payment or geocoding APIs).
  - **E2E Tests:** Execute comprehensive, documentation-driven end-to-end tests.

## TDD & Swarm Workflow
Every feature, bug fix, or behavior change follows a **Planner (Spec & Audit) -> Worker (Red-Green-Refactor)** split.

### 1. Planner / Orchestrator Rules (Design, Acceptance Criteria & Verification)
- **Do not write implementation or test code during planning.**
- Decompose requirements into independent, non-overlapping cycles so parallel workers never edit the same file (including shared fixtures) simultaneously. Schedule cycles touching the same file sequentially.
- Output a concrete test and execution plan before spawning workers:
  - Exact relative file paths (test file, any allowed shared fixture/test-data files, and target implementation file)
  - Function, class, or component signatures, types, and exception behavior
  - Acceptance criteria: behaviors to verify, key edge cases, and concrete `Input -> Expected Output` cases
  - Exact test commands that must pass for each cycle
  - Explicit out-of-scope boundaries
- Spawn one fast worker per independent cycle, passing only its assigned cycle.
- **Final Audit:** After workers report `GREEN`, audit the `git diff` and test output to verify that no assertions were skipped, weakened, or mocked away, then run the full test suite and linter once to catch cross-module regressions.

### 2. Worker / Executor Rules (Implement, Test & Fix)
- Stay strictly within the assigned Cycle N. Do not implement later cycles or out-of-scope items.
- **RED:** Write the failing tests defined in the planner's spec in the assigned test file. Shared fixtures, test configuration, or test data may be modified only when explicitly included in the cycle plan. Production implementation files must remain unchanged until RED is confirmed. Run the assigned test command directly and verify it fails for the expected assertion reason (not a syntax or import error).
- **GREEN:** Edit only the assigned implementation file. Run a tight `edit -> run -> fix` loop directly against the test runner until all tests pass, keeping noisy stack traces and logs out of the planner's context. Never delete, skip, mock away, or weaken test assertions to force a pass. If a test spec appears incorrect, stop and report it.
- **REFACTOR:** Refactor only when tests are green. Improve clarity without altering observable behavior, then re-run the test command.
- **ESCALATE:** If a test fails 3 consecutive times during GREEN, stop immediately and return the exact traceback to the Planner.
- **REPORT:** Return only: `Cycle N | Files touched | Test command + pass/fail | Blockers`.

## Communication and Writing Standards
- **Style and Rhetoric:** Use a plain, objective, technical-documentation style. State facts and conclusions directly. Avoid colloquial expressions, personification, metaphors, exaggeration, decorative headings, and vague generalizations.
- **References and Sentence Structure:** Explicitly identify the subject of each statement. Avoid ambiguous references that require readers to infer the intended subject. Use neutral terminology for table headers and categories, such as "Issue", "Observation", "Impact", and "Result". Avoid the sentence structure "It is X, not Y".
- **Boundaries and Uncertainty:** Avoid defensive language. Do not use qualifications, contrasts, or disclaimers as substitutes for direct answers. Do not anticipate and reject conclusions the user has not raised. Avoid habitual negative disclaimers such as "cannot prove", "cannot establish", "does not necessarily mean", "is insufficient to determine", and "cannot guarantee". State any necessary unknowns, prerequisites, and risks directly, once, without omitting them or repeating the same caveats after every assessment, source, or recommendation.