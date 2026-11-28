# Spec Delta

## MODIFIED Requirements

### Requirement: Notes written with the local model are not stored
Notes that the local Ollama model helped write SHALL be shown but SHALL NOT be saved for later, so a cloud AI's answer replaces them as soon as one is available. Notes from Gemini, Groq or OpenRouter are saved for 30 days.

#### Scenario: Local model notes
- **WHEN** the notes come from Ollama
- **THEN** they are shown, and the next lookup of that perfume asks again

#### Scenario: Groq notes are kept
- **WHEN** the notes come from Groq or OpenRouter
- **THEN** they are saved, and the next lookup of that perfume within 30 days shows them without asking again
