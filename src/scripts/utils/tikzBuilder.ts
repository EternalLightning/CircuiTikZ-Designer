/*
 * SPDX-License-Identifier: GPL-3.0-only
 * Part of CircuiTikZ-Designer; see LICENSE and NOTICE.md for copyright and origin.
 * Modified fork; license notice added 2026-10-30.
 */

import * as SVG from "@svgdotjs/svg.js"

export const enAmpOutputPlusPosition = 0.55
export const enAmpOutputPlusCommand = String.raw`node[anchor=center, transform shape=false, inner sep=0pt] at ($ (\tikzlastnode.center)!${enAmpOutputPlusPosition}!(\tikzlastnode.out) $) {$+$}`

const enAmpTextEscapes = {
	"#": "\\#", "$": "\\$", "%": "\\%", "&": "\\&", "_": "\\_",
	"{": "\\{", "}": "\\}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}", "\\": "\\textbackslash{}",
	"[": "\\char91\\relax", "]": "\\char93\\relax", "(": "\\char40\\relax", ")": "\\char41\\relax",
}

export function encodeEnAmpText(text: string): string {
	return [...text].map(character => enAmpTextEscapes[character] ?? character).join("")
}

export function decodeEnAmpText(tex: string): string {
	return tex.replace(/\\(?:[#$%&_{}]|(?:textasciitilde|textasciicircum|textbackslash)\{\}|char(?:40|41|91|93)\\relax)/g,
		(token) => Object.keys(enAmpTextEscapes).find(character => enAmpTextEscapes[character] === token) ?? token)
}

export type TikzNodeCommand = {
	options: string[]
	name?: string
	position?: string | SVG.Point
	content?: string
	additionalNodes: TikzNodeCommand[]
}

export type CircuitikzTo = {
	options: string[]
	name?: string
}

export type TikzPathCommand = {
	options: string[]
	coordinates: (string | SVG.Point)[]
	connectors: (string | CircuitikzTo)[]
	additionalNodes: TikzNodeCommand[]
	/**
	 * optional TikZ node commands which are placed directly after the coordinate with the same index
	 */
	coordinateNodes?: (string | null)[]
}

export function buildTikzStringFromNodeCommand(command: TikzNodeCommand): string {
	return "\\" + convertNodeCommand(command) + ";"
}

function convertNodeCommand(command: TikzNodeCommand): string {
	let outputString: string[] = ["node"]

	if (command.options.length > 0) {
		outputString.push("[" + command.options.join(", ") + "]")
	}

	if (command.name) {
		outputString.push("(" + command.name + ")")
	}
	outputString.push(" at ")
	outputString.push(coordToString(command.position))
	outputString.push("{" + (command.content ?? "") + "}")

	for (const additionalCommand of command.additionalNodes) {
		outputString.push(" " + convertNodeCommand(additionalCommand))
	}

	return outputString.join("")
}

export function buildTikzStringFromPathCommand(command: TikzPathCommand): string {
	return "\\" + convertPathCommand(command) + ";"
}

function convertPathCommand(command: TikzPathCommand): string {
	if (command.coordinates.length !== command.connectors.length + 1) {
		throw new Error(
			"Building path command failed! Number of coordinates has to be one more than number of coordinate connectors"
		)
	}
	if (command.coordinates.length < 2) {
		throw new Error("Building path command failed! Number of coordinates has to be at least 2")
	}
	let outputString: string[] = []
	let drawIndex = command.options.indexOf("draw")
	if (drawIndex >= 0) {
		outputString.push("draw")
		command.options.splice(drawIndex, 1)
	} else {
		outputString.push("path")
	}

	if (command.options.length > 0) {
		outputString.push("[" + command.options.join(", ") + "]")
	}

	for (let index = 0; index < command.connectors.length; index++) {
		const coordinate = command.coordinates[index]
		const connector = command.connectors[index]

		outputString.push(" " + coordToString(coordinate))
		const coordinateNode = command.coordinateNodes?.[index]
		if (coordinateNode) {
			outputString.push(" " + coordinateNode)
		}
		if (typeof connector == "string") {
			outputString.push(" " + connector)
		} else {
			outputString.push(" " + buildCircuitikzTo(connector))
		}
	}

	outputString.push(" " + coordToString(command.coordinates.at(-1)))
	const lastCoordinateNode = command.coordinateNodes?.[command.coordinates.length - 1]
	if (lastCoordinateNode) {
		outputString.push(" " + lastCoordinateNode)
	}

	for (const additionalCommand of command.additionalNodes) {
		// check that additionalCommand is not null
		if (additionalCommand) {
			outputString.push(" " + convertNodeCommand(additionalCommand))
		}
	}

	return outputString.join("")
}

function coordToString(coord: string | SVG.Point) {
	if (typeof coord == "string") {
		return coord
	} else {
		return coord.toTikzString()
	}
}

function buildCircuitikzTo(command: CircuitikzTo): string {
	let outputString: string[] = [...command.options]

	if (command.name) {
		outputString.push("name=" + command.name)
	}

	return "to[" + outputString.join(", ") + "]"
}
