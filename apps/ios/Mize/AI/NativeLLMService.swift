import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

/// On-device native LLM bridge powered by Apple Foundation Models (`iOS 26+`).
/// Gracefully reports `'unavailable'` and rejects with `LLM_UNAVAILABLE` on pre-iOS 26
/// or hardware without Apple Intelligence.
final class NativeLLMService: @unchecked Sendable {
    private actor TaskRegistry {
        private var tasks: [String: Task<String, Error>] = [:]

        func set(_ task: Task<String, Error>, for id: String) {
            tasks[id]?.cancel()
            tasks[id] = task
        }

        func remove(_ id: String) {
            tasks.removeValue(forKey: id)
        }

        func cancel(_ id: String) {
            tasks[id]?.cancel()
            tasks.removeValue(forKey: id)
        }
    }

    private let registry = TaskRegistry()

    var providerName: String {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            return availability() == "unavailable" ? "none" : "apple-foundation-models"
        }
        #endif
        return "none"
    }

    /// Returns `'available' | 'downloadable' | 'downloading' | 'unavailable'` per #3 §3.
    func availability() -> String {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            switch SystemLanguageModel.default.availability {
            case .available:
                return "available"
            case .unavailable(.modelNotReady):
                return "downloadable"
            case .unavailable(.appleIntelligenceNotEnabled),
                 .unavailable(.deviceNotEligible):
                return "unavailable"
            case .unavailable:
                return "unavailable"
            @unknown default:
                return "unavailable"
            }
        }
        #endif
        return "unavailable"
    }

    /// Apple Intelligence downloads are system-managed; returns current availability status.
    func download() -> [String: Any] {
        ["status": availability()]
    }

    func cancel(requestId: String) async {
        await registry.cancel(requestId)
    }

    func promptText(
        systemPrompt: String,
        prompt: String,
        responseSchema: [String: Any]?,
        requestId: String,
        maxOutputChars: Int
    ) async throws -> [String: Any] {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            let currentStatus = availability()
            switch currentStatus {
            case "unavailable":
                throw BridgeError(
                    code: .llmUnavailable,
                    name: "PromptApiUnavailableError",
                    message: "Apple Intelligence on-device language model is unavailable on this device."
                )
            case "downloadable", "downloading":
                throw BridgeError(
                    code: .llmNotReady,
                    name: "PromptApiModelNotReadyError",
                    message: "Apple Intelligence model assets are not ready yet."
                )
            default:
                break
            }

            let task = Task<String, Error> {
                try await self.executeFoundationModelPrompt(
                    systemPrompt: systemPrompt,
                    prompt: prompt,
                    responseSchema: responseSchema,
                    maxOutputChars: maxOutputChars
                )
            }

            await registry.set(task, for: requestId)
            defer {
                Task { await self.registry.remove(requestId) }
            }

            do {
                let text = try await task.value
                return ["text": text]
            } catch is CancellationError {
                throw BridgeError(
                    code: .llmCancelled,
                    name: "AbortError",
                    message: "LLM generation was cancelled."
                )
            } catch let bridgeErr as BridgeError {
                throw bridgeErr
            } catch {
                throw Self.mapFoundationModelsError(error)
            }
        }
        #endif

        throw BridgeError(
            code: .llmUnavailable,
            name: "PromptApiUnavailableError",
            message: "On-device Foundation Models require iOS 26 or later."
        )
    }

    // MARK: - iOS 26+ FoundationModels Execution

    #if canImport(FoundationModels)
    @available(iOS 26.0, *)
    private func executeFoundationModelPrompt(
        systemPrompt: String,
        prompt: String,
        responseSchema: [String: Any]?,
        maxOutputChars: Int
    ) async throws -> String {
        try Task.checkCancellation()

        let effectiveMaxChars = max(512, maxOutputChars)
        let maxTokens = max(256, effectiveMaxChars / 3)
        let options = GenerationOptions(maximumResponseTokens: maxTokens)

        if let responseSchema,
           let generationSchema = try? Self.buildGenerationSchema(from: responseSchema) {
            let session = LanguageModelSession(instructions: systemPrompt)
            do {
                let response = try await session.respond(
                    to: prompt,
                    schema: generationSchema,
                    options: options
                )
                try Task.checkCancellation()
                return response.content.jsonString
            } catch let genErr as LanguageModelSession.GenerationError {
                // Fall back to strict JSON text instructions only if schema guide itself is rejected
                if case .unsupportedGuide = genErr {
                    return try await respondWithStrictJsonInstructions(
                        systemPrompt: systemPrompt,
                        prompt: prompt,
                        responseSchema: responseSchema,
                        options: options
                    )
                }
                throw genErr
            }
        }

        return try await respondWithStrictJsonInstructions(
            systemPrompt: systemPrompt,
            prompt: prompt,
            responseSchema: responseSchema,
            options: options
        )
    }

    @available(iOS 26.0, *)
    private func respondWithStrictJsonInstructions(
        systemPrompt: String,
        prompt: String,
        responseSchema: [String: Any]?,
        options: GenerationOptions
    ) async throws -> String {
        var combinedInstructions = systemPrompt
        if let responseSchema,
           let schemaJson = try? BridgeJSON.encodeObject(responseSchema) {
            combinedInstructions += "\n\nReturn ONLY a single valid JSON value matching this JSON Schema (no markdown fences, no commentary):\n\(schemaJson)"
        }
        let session = LanguageModelSession(instructions: combinedInstructions)
        let response = try await session.respond(to: prompt, options: options)
        try Task.checkCancellation()
        return Self.stripJsonFences(response.content)
    }

    @available(iOS 26.0, *)
    private static func buildGenerationSchema(from schemaDict: [String: Any]) throws -> GenerationSchema {
        let root = try convertSchemaNode(schemaDict, name: "ResponseRoot")
        return try GenerationSchema(root: root, dependencies: [])
    }

    @available(iOS 26.0, *)
    private static func convertSchemaNode(
        _ node: [String: Any],
        name: String
    ) throws -> DynamicGenerationSchema {
        let description = node["description"] as? String

        if let enumValues = node["enum"] as? [String], !enumValues.isEmpty {
            return DynamicGenerationSchema(
                name: name,
                description: description,
                anyOf: enumValues
            )
        }

        let typeName = (node["type"] as? String)?.lowercased() ?? "object"

        switch typeName {
        case "string":
            return DynamicGenerationSchema(type: String.self)
        case "boolean":
            return DynamicGenerationSchema(type: Bool.self)
        case "integer":
            return DynamicGenerationSchema(type: Int.self)
        case "number":
            return DynamicGenerationSchema(type: Double.self)
        case "array":
            let itemDict = node["items"] as? [String: Any] ?? ["type": "string"]
            let itemSchema = try convertSchemaNode(itemDict, name: "\(name)Item")
            return DynamicGenerationSchema(arrayOf: itemSchema)
        case "object":
            let propsDict = node["properties"] as? [String: [String: Any]] ?? [:]
            let requiredSet = Set(node["required"] as? [String] ?? [])
            var properties: [DynamicGenerationSchema.Property] = []
            for key in propsDict.keys.sorted() {
                guard let propSchemaDict = propsDict[key] else { continue }
                let childName = "\(name)_\(key)"
                let childSchema = try convertSchemaNode(propSchemaDict, name: childName)
                let propDesc = propSchemaDict["description"] as? String
                properties.append(
                    DynamicGenerationSchema.Property(
                        name: key,
                        description: propDesc,
                        schema: childSchema,
                        isOptional: !requiredSet.contains(key)
                    )
                )
            }
            return DynamicGenerationSchema(
                name: name,
                description: description,
                properties: properties
            )
        default:
            return DynamicGenerationSchema(type: String.self)
        }
    }

    @available(iOS 26.0, *)
    private static func mapFoundationModelsError(_ error: Error) -> BridgeError {
        if let genErr = error as? LanguageModelSession.GenerationError {
            switch genErr {
            case .exceededContextWindowSize:
                return BridgeError(
                    code: .llmContextExceeded,
                    name: "PromptApiQuotaError",
                    message: "Input exceeded the on-device language model context window."
                )
            case .assetsUnavailable:
                return BridgeError(
                    code: .llmNotReady,
                    name: "PromptApiModelNotReadyError",
                    message: "On-device model assets are currently unavailable."
                )
            case .guardrailViolation:
                return BridgeError(
                    code: .llmGenerationFailed,
                    name: "Error",
                    message: "On-device model refused this content due to safety guardrails."
                )
            case .unsupportedLanguageOrLocale:
                return BridgeError(
                    code: .llmUnavailable,
                    name: "PromptApiUnavailableError",
                    message: "Current language or locale is unsupported by Apple Intelligence."
                )
            default:
                return BridgeError(
                    code: .llmGenerationFailed,
                    name: "Error",
                    message: genErr.localizedDescription
                )
            }
        }
        return BridgeError(
            code: .llmGenerationFailed,
            name: "Error",
            message: error.localizedDescription
        )
    }
    #endif

    private static func stripJsonFences(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("```") else { return trimmed }
        var lines = trimmed.components(separatedBy: .newlines)
        if lines.first?.hasPrefix("```") == true {
            lines.removeFirst()
        }
        if lines.last?.trimmingCharacters(in: .whitespaces) == "```" {
            lines.removeLast()
        }
        return lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
