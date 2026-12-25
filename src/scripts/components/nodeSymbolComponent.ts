/*
 * SPDX-License-Identifier: GPL-3.0-only
 * Part of CircuiTikZ-Designer; see LICENSE and NOTICE.md for copyright and origin.
 * Modified fork; license notice added 2026-10-30.
 */

import * as SVG from "@svgdotjs/svg.js"
import {
	BooleanProperty,
	buildTikzStringFromNodeCommand,
	CanvasController,
	closestBasicDirection,
	ChoiceEntry,
	ChoiceProperty,
	CircuitComponent,
	ComponentSymbol,
	defaultFill,
	defaultStroke,
	EnumOption,
	InfoProperty,
	MainController,
	NodeComponent,
	NodeSaveObject,
	PropertyCategories,
	SaveController,
	SectionHeaderProperty,
	SelectionController,
	SliderProperty,
	SnappingInfo,
	SnapPoint,
	SymbolOption,
	TextProperty,
	TikzNodeCommand,
	Undo,
	Variant,
} from "../internal"
import { selectedBoxWidth } from "../utils/selectionHelper"
import { encodeEnAmpText, enAmpOutputPlusCommand, enAmpOutputPlusPosition } from "../utils/tikzBuilder"

const scaleEdges = [
	{ axis: "x", direction: -1 },
	{ axis: "x", direction: 1 },
	{ axis: "y", direction: -1 },
	{ axis: "y", direction: 1 },
] as const

// TODO don't use <use> element as the component visualisation, but directly the symbol's children

export type NodeSymbolSaveObject = NodeSaveObject & {
	id: string
	options?: string[]
	enAmpText?: string
	enAmpTextTex?: string
	enAmpOutputPlus?: boolean
}

/**
 * The class representing all node components which are based on static symbols from the symbol database, i.e. node circuitikz symbols
 */
export class NodeSymbolComponent extends NodeComponent {
	private static jsonID = "node"
	static {
		CircuitComponent.jsonSaveMap.set(NodeSymbolComponent.jsonID, NodeSymbolComponent)
	}
	/**
	 * All the possible symbol variants for this node component.
	 */
	public referenceSymbol: ComponentSymbol

	protected optionProperties: Map<BooleanProperty, SymbolOption>
	protected optionEnumProperties: Map<ChoiceProperty<ChoiceEntry>, EnumOption>
	protected componentVariant: Variant

	protected scaleProperty: SliderProperty
	private axisScaleProperties: Record<"x" | "y", TextProperty>
	private scaleEdgeGroup?: SVG.G
	private enAmpText?: TextProperty
	private enAmpTextTex?: string
	private enAmpTextRendering?: SVG.Text
	private enAmpOutputPlus?: SVG.Text
	private showEnAmpOutputPlus = true

	constructor(symbol: ComponentSymbol) {
		super()
		this.displayName = symbol.displayName
		this.referenceSymbol = symbol

		this.optionProperties = new Map()
		this.optionEnumProperties = new Map()

		this.scaleState = new SVG.Point(1, 1)
		this.scaleProperty = new SliderProperty(
			"缩放",
			0.1,
			10,
			0.01,
			new SVG.Number(1),
			true,
			undefined,
			"manipulation:scale"
		)
		this.scaleProperty.addChangeListener((ev) => {
			this.scaleState = new SVG.Point(
				Math.sign(this.scaleState.x) * ev.value.value,
				Math.sign(this.scaleState.y) * ev.value.value
			)
			this.syncScaleProperties()
			this.update()
		})
		this.properties.add(PropertyCategories.manipulation, this.scaleProperty)
		this.axisScaleProperties = { x: this.addAxisScaleProperty("x"), y: this.addAxisScaleProperty("y") }

		// initialize UI for options handling
		const isEnAmp = symbol.tikzName === "en amp"
		if (isEnAmp || symbol.possibleOptions.length > 0 || symbol.possibleEnumOptions.length > 0) {
			this.properties.add(
				PropertyCategories.options,
				new SectionHeaderProperty("选项", undefined, "options:header")
			)
			for (const option of symbol.possibleOptions) {
				const property = new BooleanProperty(
					option.displayName ?? option.name,
					false,
					false,
					undefined,
					"options:option" + option.name
				)
				property.addChangeListener((ev) => {
					this.updateOptions()
				})
				this.optionProperties.set(property, option)
				this.properties.add(PropertyCategories.options, property)
			}
			for (const enumOption of symbol.possibleEnumOptions) {
				let choices: ChoiceEntry[] = enumOption.selectNone ? [{ key: "-", name: "--default--" }] : []
				enumOption.options.forEach((option) => {
					choices.push({ key: option.name, name: option.displayName ?? option.name })
				})
				const property = new ChoiceProperty(
					enumOption.displayName,
					choices,
					choices[0],
					undefined,
					"options:enum_" + enumOption.displayName
				)

				property.addChangeListener((ev) => {
					this.updateOptions()
				})
				this.optionEnumProperties.set(property, enumOption)
				this.properties.add(PropertyCategories.options, property)
			}
		}

		this.componentVariant = symbol.getVariant(this.optionsFromProperties())
		this.size = new SVG.Point(this.componentVariant.viewBox.w, this.componentVariant.viewBox.h)
		this.defaultTextPosition = this.componentVariant.textPosition.point.add(this.componentVariant.mid)

		this.componentVisualization = CanvasController.instance.canvas.use(this.componentVariant.symbol)
		this.componentVisualization.fill("none")
		this.componentVisualization.stroke(defaultStroke)
		this.componentVisualization.node.style.color = defaultStroke
		this.referencePosition = this.componentVariant.mid
		this.visualization.add(this.componentVisualization)
		this.dragElement = this.componentVisualization

		if (isEnAmp) {
			this.enAmpText = new TextProperty("运放内部文字", "∞", "输入 A 可显示 ▷ A，输入 ∞ 可恢复默认样式。", undefined, "options:enAmpText")
			this.enAmpText.addChangeListener(() => {
				this.enAmpTextTex = undefined
				this.update()
			})
			this.properties.add(PropertyCategories.options, this.enAmpText)
			this.enAmpTextRendering = new SVG.Text().addTo(this.visualization).addClass("pointerNone").font({
				family: '"Computer Modern Serif", serif', size: 16, anchor: "middle",
			}).attr({ x: this.componentVariant.mid.x, y: 15.3, stroke: "none" })
			this.enAmpOutputPlus = new SVG.Text().addTo(this.visualization).plain("+").addClass("pointerNone").font({
				family: '"Computer Modern Serif", serif', size: 13.3, anchor: "middle",
			}).attr({ "dominant-baseline": "central", stroke: "none" })
			this.updateTheme()
		}

		this.addInfo()

		this.snappingPoints = this.componentVariant.pins.map(
			(pin) => new SnapPoint(this, pin.name, pin.point.add(this.componentVariant.mid))
		)
	}

	private addAxisScaleProperty(axis: "x" | "y"): TextProperty {
		const property = new TextProperty(
			axis + "scale",
			"1",
			(axis === "x" ? "沿元件自身的横轴缩放" : "沿元件自身的纵轴缩放") + "，负值会翻转。",
			(value) => Number.isFinite(Number(value)) && Number(value) !== 0 ? "" : "请输入非零数值。",
			"manipulation:" + axis + "scale"
		)
		property.addChangeListener(({ value }) => {
			this.scaleState = this.scaleState.clone()
			this.scaleState[axis] = Number(value)
			if (axis === "x") this.scaleProperty.value = new SVG.Number(Math.abs(this.scaleState.x))
			this.update()
		})
		this.properties.add(PropertyCategories.manipulation, property)
		return property
	}

	private syncScaleProperties(): void {
		this.scaleProperty.value = new SVG.Number(Math.abs(this.scaleState.x))
		this.axisScaleProperties.x.value = String(this.scaleState.x)
		this.axisScaleProperties.y.value = String(this.scaleState.y)
	}

	public flip(horizontal: boolean): void {
		super.flip(horizontal)
		this.syncScaleProperties()
	}

	public viewSelected(show: boolean): void {
		super.viewSelected(show)
		this.resizable(show && this.isSelected && SelectionController.instance.currentlySelectedComponents.length === 1)
	}

	public resizable(resize: boolean): void {
		if (!resize) {
			this.scaleEdgeGroup?.remove()
			this.scaleEdgeGroup = undefined
		} else if (!this.scaleEdgeGroup) {
			this.scaleEdgeGroup = CanvasController.instance.canvas.group()
			for (const { axis, direction } of scaleEdges) {
				const edge = this.scaleEdgeGroup.line().addClass("node-scale-edge")
				this.enableScaleEdgeDrag(edge, axis, direction)
			}
			this.recalculateSelectionVisuals()
		}
	}

	private enableScaleEdgeDrag(edge: SVG.Line, axis: "x" | "y", direction: number): void {
		let drag: { pointerId: number; move: (event: PointerEvent) => void; changed: () => boolean } | undefined
		edge.on("pointerdown", (event: PointerEvent) => {
			if (event.button !== 0 || !event.isPrimary) return
			event.preventDefault()
			if (document.activeElement instanceof HTMLElement) document.activeElement.blur()

			const start = CanvasController.eventToPoint(event, false)
			const inverseRotation = new SVG.Matrix({ rotate: this.rotationDeg })
			const scale = this.scaleState.clone()
			const sign = Math.sign(scale[axis]) || 1
			const minimumScale = Math.min(0.01, Math.abs(scale[axis]) || 0.01)
			const position = this.position.clone()
			const box = this.getSelectionBox()
			const span = axis === "x" ? box.w : box.h
			const oppositeEdge = new SVG.Point(box.cx, box.cy)
			oppositeEdge[axis] -= direction * span / 2
			const anchor = oppositeEdge.transform(this.getTransformMatrix())

			edge.node.setPointerCapture(event.pointerId)
			drag = {
				pointerId: event.pointerId,
				move: (event) => {
					const delta = CanvasController.eventToPoint(event, false).sub(start).transform(inverseRotation)[axis]
					const magnitude = Math.max(minimumScale, Math.abs(scale[axis]) + sign * direction * delta / span)
					const next = delta === 0 ? scale[axis] : sign * Number(magnitude.toPrecision(7))
					if (next === this.scaleState[axis]) return
					this.scaleState = scale.clone()
					this.scaleState[axis] = next
					this.position = position
					// Keep the opposite edge stationary as the component changes size.
					this.position = position.add(anchor.sub(oppositeEdge.transform(this.getTransformMatrix())))
					this.syncScaleProperties()
					this.update()
				},
				changed: () => this.scaleState[axis] !== scale[axis],
			}
		})
		edge.on("pointermove pointerup", (event: PointerEvent) => {
			if (drag?.pointerId === event.pointerId) drag.move(event)
		})
		edge.on("lostpointercapture", (event: PointerEvent) => {
			if (drag?.pointerId !== event.pointerId) return
			if (drag.changed()) Undo.addState()
			drag = undefined
		})
		edge.on("touchstart touchend", (event: TouchEvent) => event.stopPropagation())
	}

	protected optionsFromProperties(): SymbolOption[] {
		const selectedOptions: SymbolOption[] = []
		this.optionProperties.forEach((option, property) => {
			if (property.value) {
				selectedOptions.push(option)
			}
		})
		this.optionEnumProperties.forEach((option, property) => {
			if (property.value.key != "-") {
				selectedOptions.push(
					option.options.find((o) => {
						return o.name == property.value.key
					})
				)
			}
		})
		return selectedOptions
	}

	protected addInfo() {
		this.properties.add(PropertyCategories.info, new SectionHeaderProperty("信息"))
		// the tikz id of the component. e.g. "nmos" in "\node[nmos] at (0,0){};"
		this.properties.add(PropertyCategories.info, new InfoProperty("ID", this.referenceSymbol.tikzName))
	}

	protected setPropertiesFromOptions(options: SymbolOption[]) {
		this.optionProperties.forEach((value, property) => {
			if (options.find((op) => op.name == value.name)) {
				property.value = true
			} else {
				property.value = false
			}
		})
		this.optionEnumProperties.forEach((enumOption, property) => {
			let foundOption = false
			for (const option of enumOption.options) {
				if (options.find((op) => op.name == option.name)) {
					foundOption = true
					property.value = property.entries.find((entry) => entry.key == option.name)
					break
				}
			}
			if (!foundOption) {
				property.value = property.entries[0]
			}
		})
		this.updateOptions()
	}

	protected updateOptions() {
		this.componentVariant = this.referenceSymbol.getVariant(this.optionsFromProperties())
		this.referencePosition = this.componentVariant.mid
		this.componentVisualization.node.setAttribute("href", "#" + this.componentVariant.symbol.id())
		this.size = new SVG.Point(this.componentVariant.viewBox.w, this.componentVariant.viewBox.h)
		this.defaultTextPosition = this.componentVariant.textPosition.point.add(this.componentVariant.mid)

		this.snappingPoints = this.componentVariant.pins.map(
			(pin) => new SnapPoint(this, pin.name, pin.point.add(this.componentVariant.mid))
		)
		this.update()
	}

	public getSnappingInfo(): SnappingInfo {
		return {
			trackedSnappingPoints: this.snappingPoints,
			additionalSnappingPoints: [new SnapPoint(this, "center", this.componentVariant.mid)],
		}
	}

	public update() {
		let m = this.getTransformMatrix()
		this.componentVisualization.transform(m)
		this._bbox = this.componentVariant.viewBox.transform(m)

		if (this.enAmpText) {
			const text = this.enAmpText.value
			const defaultText = text === "∞" && this.enAmpTextTex === undefined
			this.componentVisualization.node.style.setProperty("--en-amp-default-text", defaultText ? "var(--bs-emphasis-color, #000)" : "none")
			this.enAmpTextRendering.plain(defaultText ? "" : text === "A" && this.enAmpTextTex === undefined ? "▷ A" : text).transform(m)
			const mid = this.componentVariant.mid
			const output = this.componentVariant.pins.find(pin => pin.name === "out").point
			const mark = mid.add(output.mul(enAmpOutputPlusPosition)).transform(m)
			this.enAmpOutputPlus.attr({ x: mark.x, y: mark.y, display: this.showEnAmpOutputPlus ? null : "none" })
		}
		this.updatePositionedLabel()

		this.recalculateSelectionVisuals()
		this.recalculateSnappingPoints()
	}

	public updateTheme(): void {
		super.updateTheme()
		this.enAmpTextRendering?.fill(defaultStroke)
		this.enAmpOutputPlus?.fill(defaultStroke)
	}

	private getSelectionBox(): SVG.Box {
		const box = this.componentVariant.viewBox
		const padding = (this.componentVariant.maxStroke + selectedBoxWidth) / 2
		return new SVG.Box(box.x - padding, box.y - padding, box.w + 2 * padding, box.h + 2 * padding)
	}

	protected recalculateSelectionVisuals(): void {
		const box = this.getSelectionBox()
		const matrix = this.getTransformMatrix()
		this.selectionElement?.size(box.w, box.h).move(box.x, box.y).transform(matrix)

		if (this.scaleEdgeGroup) {
			const [left, right, top, bottom] = this.scaleEdgeGroup.children() as SVG.List<SVG.Line>
			left.plot(box.x, box.y, box.x, box.y2)
			right.plot(box.x2, box.y, box.x2, box.y2)
			top.plot(box.x, box.y, box.x2, box.y)
			bottom.plot(box.x, box.y2, box.x2, box.y2)
			const rotation = new SVG.Matrix({ rotate: -this.rotationDeg })
			const xCursor = closestBasicDirection(new SVG.Point(1, 0).transform(rotation)).pointer
			const yCursor = closestBasicDirection(new SVG.Point(0, 1).transform(rotation)).pointer
			left.node.style.cursor = right.node.style.cursor = xCursor
			top.node.style.cursor = bottom.node.style.cursor = yCursor
			this.scaleEdgeGroup.transform(matrix)
		}
	}

	public toJson(): NodeSymbolSaveObject {
		let data = super.toJson() as NodeSymbolSaveObject
		data.type = NodeSymbolComponent.jsonID
		data.id = this.referenceSymbol.tikzName

		if (this.componentVariant.options.length > 0) {
			data.options = this.componentVariant.options.map((option) => option.displayName ?? option.name)
		}
		if (this.name.value) {
			data.name = this.name.value
		}
		if (this.enAmpText) {
			if (this.enAmpText.value !== "∞" || this.enAmpTextTex !== undefined) data.enAmpText = this.enAmpText.value
			if (this.enAmpTextTex !== undefined) data.enAmpTextTex = this.enAmpTextTex
			if (this.showEnAmpOutputPlus) data.enAmpOutputPlus = true
		}

		return data
	}

	public toTikzString(): string {
		let command: TikzNodeCommand = {
			options: [this.referenceSymbol.tikzName],
			additionalNodes: [],
		}
		this.buildTikzCommand(command)
		return buildTikzStringFromNodeCommand(command)
	}

	protected buildTikzCommand(command: TikzNodeCommand): void {
		command.options.push(...this.referenceSymbol.optionsToStringArray(this.optionsFromProperties()))
		if (this.enAmpText) {
			const text = this.enAmpText.value
			if (this.enAmpTextTex !== undefined) command.options.push("en amp text={" + this.enAmpTextTex + "}")
			else if (text === "A") command.options.push("en amp text A")
			else if (text !== "∞") command.options.push("en amp text={" + encodeEnAmpText(text) + "}")
			if (this.showEnAmpOutputPlus) command.options.push("append after command={" + enAmpOutputPlusCommand + "}")
		}
		super.buildTikzCommand(command)
	}

	protected applyJson(saveObject: NodeSymbolSaveObject): void {
		super.applyJson(saveObject)
		if (this.enAmpText) {
			this.enAmpText.value = saveObject.enAmpText ?? "∞"
			this.enAmpTextTex = saveObject.enAmpTextTex
			this.showEnAmpOutputPlus = saveObject.enAmpOutputPlus === true
		}
		let options = saveObject.options ?? []
		this.setPropertiesFromOptions(this.referenceSymbol.getOptionsFromOptionNames(options))
		this.syncScaleProperties()
		this.update()
		this.updateTheme()
	}

	public static fromJson(saveObject: NodeSymbolSaveObject): NodeSymbolComponent {
		let symbol: ComponentSymbol

		if (SaveController.instance.currentlyLoadedSaveVersion != "") {
			symbol = MainController.instance.symbols.find((symbol) => symbol.tikzName == saveObject.id)
		} else {
			let idParts = saveObject.id.split("_")
			symbol = MainController.instance.symbols.find(
				(symbol) => symbol.tikzName == idParts[1].replaceAll("-", " ")
			)
			saveObject.options = idParts.slice(2)
		}
		if (symbol) {
			let nodeComponent: NodeSymbolComponent = new NodeSymbolComponent(symbol)
			return nodeComponent
		} else {
			console.error("no node symbol found for saveObject: " + JSON.stringify(saveObject))
			return null
		}
	}

	public copyForPlacement(): NodeSymbolComponent {
		let newComponent = new NodeSymbolComponent(this.referenceSymbol)
		newComponent.rotationDeg = this.rotationDeg
		newComponent.scaleState = new SVG.Point(this.scaleState)
		newComponent.syncScaleProperties()
		if (this.enAmpText) {
			newComponent.enAmpText.value = this.enAmpText.value
			newComponent.enAmpTextTex = this.enAmpTextTex
			newComponent.showEnAmpOutputPlus = this.showEnAmpOutputPlus
		}
		return newComponent
	}
}
