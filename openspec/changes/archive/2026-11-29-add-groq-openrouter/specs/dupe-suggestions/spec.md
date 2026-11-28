# Spec Delta

## MODIFIED Requirements

### Requirement: Dupe lists written with the local model are not stored
A dupe list that the local Ollama model helped write SHALL be shown but SHALL NOT be saved for later, so that a cloud AI's list replaces it as soon as one is available. Lists from Gemini, Groq or OpenRouter are saved for 30 days. Lists saved by older versions of the extension SHALL NOT be reused.

#### Scenario: Local model list is not kept
- **WHEN** a dupe list comes from Ollama
- **THEN** it is shown, and the next lookup of that perfume asks again

#### Scenario: Groq list is kept
- **WHEN** a dupe list comes from Groq or OpenRouter
- **THEN** it is saved, and the next lookup of that perfume within 30 days shows it without asking again

#### Scenario: Old saved list is ignored
- **WHEN** a dupe list saved by an older version is in storage
- **THEN** it is not used and the list is looked up afresh
