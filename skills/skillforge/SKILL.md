---
name: skillforge
description: "Monetized skill marketplace workflow: list skills, create paid orders, verify payment, execute skill."
user-invocable: true
disable-model-invocation: false
metadata: {"version":"0.1.0","tags":["openclaw","skills","payments","marketplace"]}
---

# SkillForge Skill

## Purpose
Use this skill to run the SkillForge paid-skill lifecycle:
1) register/list skills
2) create paid orders
3) verify payment proof
4) execute authorized skill call

## Commands
- `/skillforge skills`
- `/skillforge register <slug> <version> <title> <price_usdc>`
- `/skillforge order <skill_slug> <buyer_id>`
- `/skillforge verify <order_id> <tx_hash>`
- `/skillforge execute <skill_slug> <json_payload>`
- `/skillforge events`

## Notes
- MVP payment validation rule: `tx_hash` must start with `0xpaid`
- Replace simulated verification with real x402/USDC flow in next phase
- Keep secrets server-side only