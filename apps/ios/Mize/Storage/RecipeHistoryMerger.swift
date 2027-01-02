import Foundation

/// Faithful Swift implementation of `@mize/core`'s recipe revision history merging
/// (`packages/core/src/lib/recipe/history.ts` & `history-canonical.ts`) so native
/// `db.mergeArchive` matches IndexedDB semantics byte-for-byte.
enum RecipeHistoryMerger {
    static let maxHistory = 50

    // MARK: - Baseline ID & Snapshot Extraction

    static func makeBaselineRevisionId(recipeId: String, updatedAt: Double) -> String {
        let floored = floor(updatedAt)
        let ts: Int64 = floored.isFinite ? max(0, BridgeJSON.clampedInt64(from: floored)) : 0
        return "baseline-\(recipeId)-\(ts)"
    }

    static func extractRecipeSnapshot(from recipe: [String: Any]) -> [String: Any] {
        var snapshot: [String: Any] = [
            "name": recipe["name"] as? String ?? "",
            "source": recipe["source"] as? String ?? "",
            "yield": recipe["yield"] as? [String: Any] ?? ["min": 1, "unit": "servings"],
            "difficulty": recipe["difficulty"] as? String ?? "easy",
            "equipment": recipe["equipment"] as? [String] ?? [],
            "groups": recipe["groups"] as? [[String: Any]] ?? [],
        ]
        if let imageHash = recipe["imageHash"] as? String, !imageHash.isEmpty {
            snapshot["imageHash"] = imageHash
        }
        if let variants = recipe["variants"] as? [[String: Any]], !variants.isEmpty {
            snapshot["variants"] = variants
        }
        return snapshot
    }

    // MARK: - Effective History & Merge

    static func effectiveHistoryForMerge(recipe: [String: Any]) -> [[String: Any]] {
        if let deletedAt = recipe["deletedAt"], !(deletedAt is NSNull) {
            return []
        }

        let recipeId = recipe["id"] as? String ?? ""
        let updatedAt = numericDouble(recipe["updatedAt"]) ?? 0
        let liveSnapshot = extractRecipeSnapshot(from: recipe)
        let existing = recipe["history"] as? [[String: Any]] ?? []

        if existing.isEmpty {
            return [[
                "id": makeBaselineRevisionId(recipeId: recipeId, updatedAt: updatedAt),
                "savedAt": updatedAt,
                "snapshot": liveSnapshot,
            ]]
        }

        if let headSnapshot = existing[0]["snapshot"] as? [String: Any],
           !snapshotsEqual(headSnapshot, liveSnapshot) {
            let baseId = makeBaselineRevisionId(recipeId: recipeId, updatedAt: updatedAt)
            let hasBaseId = existing.contains { ($0["id"] as? String) == baseId }
            let baselineId = hasBaseId ? "\(baseId)-live" : baseId
            if !existing.contains(where: { ($0["id"] as? String) == baselineId }) {
                let headSavedAt = numericDouble(existing[0]["savedAt"]) ?? 0
                let baselineRev: [String: Any] = [
                    "id": baselineId,
                    "savedAt": max(updatedAt, headSavedAt + 1),
                    "snapshot": liveSnapshot,
                ]
                var combined = [baselineRev]
                combined.append(contentsOf: existing)
                if combined.count > maxHistory {
                    combined = Array(combined.prefix(maxHistory))
                }
                return combined
            }
        }

        return existing
    }

    static func mergeRecipeHistory(
        primary: [[String: Any]]?,
        secondary: [[String: Any]]?
    ) -> [[String: Any]]? {
        var byId: [String: [String: Any]] = [:]
        let primaryHeadId = primary?.first?["id"] as? String

        func insert(_ list: [[String: Any]]?) {
            guard let list else { return }
            for rev in list {
                guard let id = rev["id"] as? String, !id.isEmpty else { continue }
                if var prev = byId[id] {
                    let prevComment = prev["comment"] as? String ?? ""
                    let nextComment = rev["comment"] as? String ?? ""
                    if prevComment.isEmpty && !nextComment.isEmpty {
                        prev["comment"] = nextComment
                        byId[id] = prev
                    }
                } else {
                    byId[id] = rev
                }
            }
        }

        insert(primary)
        insert(secondary)

        guard !byId.isEmpty else { return nil }

        let sorted = byId.values.sorted { a, b in
            let aId = a["id"] as? String ?? ""
            let bId = b["id"] as? String ?? ""
            if let primaryHeadId {
                if aId == primaryHeadId { return true }
                if bId == primaryHeadId { return false }
            }
            let aSaved = numericDouble(a["savedAt"]) ?? 0
            let bSaved = numericDouble(b["savedAt"]) ?? 0
            if aSaved != bSaved {
                return aSaved > bSaved
            }
            return bId.localizedCompare(aId) == .orderedAscending
        }

        return Array(sorted.prefix(maxHistory))
    }

    static func didHistoryChange(
        merged: [[String: Any]]?,
        existing: [[String: Any]]
    ) -> Bool {
        guard let merged else { return false }
        if merged.count != existing.count {
            return true
        }
        for idx in 0..<merged.count {
            let nextRev = merged[idx]
            let curRev = existing[idx]
            if (curRev["id"] as? String) != (nextRev["id"] as? String) {
                return true
            }
            let curComment = curRev["comment"] as? String ?? ""
            let nextComment = nextRev["comment"] as? String ?? ""
            if curComment != nextComment {
                return true
            }
        }
        return false
    }

    // MARK: - Canonical Snapshot Equality (mirrors history-canonical.ts)

    static func snapshotsEqual(_ a: [String: Any], _ b: [String: Any]) -> Bool {
        let ca = canonicalizeSnapshot(a)
        let cb = canonicalizeSnapshot(b)
        guard let da = try? JSONSerialization.data(withJSONObject: ca, options: [.sortedKeys]),
              let db = try? JSONSerialization.data(withJSONObject: cb, options: [.sortedKeys]) else {
            return false
        }
        return da == db
    }

    private static func normalizeProcedureText(_ text: String) -> String {
        let normalizedNewlines = text
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
        let lines = normalizedNewlines
            .components(separatedBy: "\n")
            .map { trimEnd($0) }
        return trimEnd(lines.joined(separator: "\n"))
    }

    private static func trimEnd(_ s: String) -> String {
        var result = s
        while let last = result.last, last.isWhitespace {
            result.removeLast()
        }
        return result
    }

    private static func canonicalizeEquipment(_ list: [String]?) -> [String] {
        guard let list, !list.isEmpty else { return [] }
        var seen = Set<String>()
        var out: [String] = []
        for item in list {
            let key = item.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if key.isEmpty || seen.contains(key) { continue }
            seen.insert(key)
            out.append(key)
        }
        return out.sorted()
    }

    private static func canonicalizeTimeSpan(_ span: [String: Any]?) -> Any {
        guard let span, let rawMin = numericDouble(span["minMinutes"]) else {
            return NSNull()
        }
        let minVal = BridgeJSON.clampedInt(from: rawMin.rounded())
        let maxVal: Int
        if let rawMax = numericDouble(span["maxMinutes"]) {
            let roundedMax = BridgeJSON.clampedInt(from: rawMax.rounded())
            maxVal = roundedMax > minVal ? roundedMax : minVal
        } else {
            maxVal = minVal
        }
        return [minVal, maxVal]
    }

    private static func canonicalizeTimes(_ times: [String: Any]?) -> [String: Any] {
        [
            "active": canonicalizeTimeSpan(times?["active"] as? [String: Any]),
            "inactive": canonicalizeTimeSpan(times?["inactive"] as? [String: Any]),
            "rest": canonicalizeTimeSpan(times?["rest"] as? [String: Any]),
        ]
    }

    private static func canonicalizeMakeAhead(_ spec: [String: Any]?) -> Any {
        guard let spec else { return NSNull() }
        let days: Any = numericDouble(spec["daysAhead"]) ?? NSNull()
        let note = (spec["note"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if days is NSNull && note.isEmpty {
            return NSNull()
        }
        return ["days": days, "note": note]
    }

    private static func canonicalizeSubRecipe(_ ref: [String: Any]?) -> Any {
        guard let ref, let recipeId = ref["recipeId"] as? String else {
            return NSNull()
        }
        return [
            "recipeId": recipeId,
            "variantId": ref["variantId"] as? String ?? "",
            "scale": numericDouble(ref["scale"]) ?? 1.0,
        ]
    }

    private static func canonicalizeStepBody(_ body: [String: Any]) -> [String: Any] {
        let ingredients = (body["ingredients"] as? [[String: Any]] ?? [])
            .compactMap { ($0["raw"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        return [
            "title": (body["title"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
            "optional": body.optionalBool("optional", default: false),
            "ingredients": ingredients,
            "procedure": normalizeProcedureText(body["procedure"] as? String ?? ""),
            "times": canonicalizeTimes(body["times"] as? [String: Any]),
            "makeAhead": canonicalizeMakeAhead(body["makeAhead"] as? [String: Any]),
            "subRecipe": canonicalizeSubRecipe(body["subRecipe"] as? [String: Any]),
        ]
    }

    private static func canonicalizeGroup(_ group: [String: Any]) -> [String: Any] {
        var result = canonicalizeStepBody(group)
        result["id"] = group["id"] as? String ?? ""
        return result
    }

    private static func canonicalizeVariant(_ variant: [String: Any]) -> [String: Any] {
        let overrides = variant["overrides"] as? [String: [String: Any]] ?? [:]
        let overrideEntries: [[Any]] = overrides.keys.sorted().compactMap { key in
            guard let body = overrides[key] else { return nil }
            return [key, canonicalizeStepBody(body)]
        }
        let skipped = Array(Set(variant["skippedGroupIds"] as? [String] ?? [])).sorted()
        let inserted = (variant["insertedGroups"] as? [[String: Any]] ?? []).map { ins -> [String: Any] in
            let afterId: Any = (ins["afterGroupId"] as? String) ?? NSNull()
            let grp = ins["group"] as? [String: Any] ?? [:]
            return [
                "afterGroupId": afterId,
                "group": canonicalizeGroup(grp),
            ]
        }
        return [
            "id": variant["id"] as? String ?? "",
            "name": (variant["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
            "equipment": canonicalizeEquipment(variant["equipment"] as? [String]),
            "overrides": overrideEntries,
            "skippedGroupIds": skipped,
            "insertedGroups": inserted,
        ]
    }

    private static func canonicalizeSnapshot(_ snapshot: [String: Any]) -> [String: Any] {
        let yieldDict = snapshot["yield"] as? [String: Any] ?? [:]
        let yieldMin = numericDouble(yieldDict["min"]) ?? 1.0
        let yieldMax: Any
        if let rawMax = numericDouble(yieldDict["max"]), rawMax > yieldMin {
            yieldMax = rawMax
        } else {
            yieldMax = NSNull()
        }
        let yieldUnit = (yieldDict["unit"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)

        let rawVariants = snapshot["variants"] as? [[String: Any]] ?? []
        let sortedVariants = rawVariants
            .sorted { ($0["id"] as? String ?? "").localizedCompare($1["id"] as? String ?? "") == .orderedAscending }
            .map { canonicalizeVariant($0) }

        let groups = (snapshot["groups"] as? [[String: Any]] ?? []).map { canonicalizeGroup($0) }

        return [
            "name": (snapshot["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
            "source": (snapshot["source"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
            "yield": [
                "min": yieldMin,
                "max": yieldMax,
                "unit": yieldUnit,
            ],
            "difficulty": snapshot["difficulty"] as? String ?? "easy",
            "equipment": canonicalizeEquipment(snapshot["equipment"] as? [String]),
            "imageHash": snapshot["imageHash"] as? String ?? "",
            "groups": groups,
            "variants": sortedVariants,
        ]
    }

    private static func numericDouble(_ raw: Any?) -> Double? {
        guard let raw, !(raw is NSNull) else { return nil }
        if let d = raw as? Double, d.isFinite { return d }
        if let i = raw as? Int { return Double(i) }
        if let i = raw as? Int64 { return Double(i) }
        if let num = raw as? NSNumber, CFGetTypeID(num) != CFBooleanGetTypeID() {
            let d = num.doubleValue
            return d.isFinite ? d : nil
        }
        return nil
    }
}
