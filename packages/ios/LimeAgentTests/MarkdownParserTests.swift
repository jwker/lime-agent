import Foundation
import Testing
@testable import LimeAgent

@Suite("Markdown parser")
struct MarkdownParserTests {
    @Test func parsesBlockStructures() {
        let markdown = """
        # 标题一

        段落一行
        续行

        - 项目一
        - 项目二

        1. 第一
        2. 第二

        > 引用内容

        ---

        ```swift
        let value = 1
        ```
        """

        let blocks = MarkdownParser.parse(markdown)

        #expect(blocks == [
            .heading(level: 1, content: [.text("标题一")]),
            .paragraph([.text("段落一行"), .softBreak, .text("续行")]),
            .list(MarkdownList(kind: .unordered, items: [
                MarkdownListItem(content: [.text("项目一")], children: []),
                MarkdownListItem(content: [.text("项目二")], children: []),
            ])),
            .list(MarkdownList(kind: .ordered(start: 1), items: [
                MarkdownListItem(content: [.text("第一")], children: []),
                MarkdownListItem(content: [.text("第二")], children: []),
            ])),
            .blockquote([
                .paragraph([.text("引用内容")]),
            ]),
            .thematicBreak,
            .codeBlock(MarkdownCodeBlock(language: "swift", code: "let value = 1")),
        ])
    }

    @Test func parsesInlineFormattingAndImages() {
        let markdown = """
        **加粗** *斜体* ~~删除~~ `code` `**原样**`
        [链接](https://example.com/a?x=1&y=2) 和 [相对](/docs/readme.md) 和 ![图](https://example.com/a.png)
        """

        #expect(MarkdownParser.parse(markdown) == [
            .paragraph([
                .strong([.text("加粗")]),
                .text(" "),
                .emphasis([.text("斜体")]),
                .text(" "),
                .strikethrough([.text("删除")]),
                .text(" "),
                .code("code"),
                .text(" "),
                .code("**原样**"),
                .softBreak,
                .link(text: [.text("链接")], destination: "https://example.com/a?x=1&y=2"),
                .text(" 和 "),
                .link(text: [.text("相对")], destination: "/docs/readme.md"),
                .text(" 和 "),
                .image(alt: [.text("图")], source: "https://example.com/a.png", title: nil),
            ]),
        ])
    }

    @Test func parsesNestedEmphasisAndUnderscoreBoundaries() {
        let markdown = "***粗斜*** 和 **粗 *斜* ~~删~~** 和 _下划线_ 和 foo_bar_baz 和 __粗__"

        #expect(MarkdownParser.parse(markdown) == [
            .paragraph([
                .emphasis([.strong([.text("粗斜")])]),
                .text(" 和 "),
                .strong([
                    .text("粗 "),
                    .emphasis([.text("斜")]),
                    .text(" "),
                    .strikethrough([.text("删")]),
                ]),
                .text(" 和 "),
                .emphasis([.text("下划线")]),
                .text(" 和 foo_bar_baz 和 "),
                .strong([.text("粗")]),
            ]),
        ])
    }

    @Test func parsesEmphasisSharingClosingDelimiters() {
        #expect(MarkdownParser.parse("**粗体 *斜体***") == [
            .paragraph([
                .strong([.text("粗体 "), .emphasis([.text("斜体")])]),
            ]),
        ])
        #expect(MarkdownParser.parse("*斜体 **粗体***") == [
            .paragraph([
                .emphasis([.text("斜体 "), .strong([.text("粗体")])]),
            ]),
        ])
    }

    @Test func parsesLongUnmatchedDelimitersWithoutQuadraticBlowup() {
        let starInput = String(repeating: "*a ", count: 10_000)
        let underscoreInput = String(repeating: "_a ", count: 10_000)
        let clock = ContinuousClock()
        var starBlocks: [MarkdownBlock] = []
        var underscoreBlocks: [MarkdownBlock] = []
        let elapsed = clock.measure {
            starBlocks = MarkdownParser.parse(starInput)
            underscoreBlocks = MarkdownParser.parse(underscoreInput)
        }

        #expect(starBlocks == [.paragraph([.text(String(starInput.dropLast()))])])
        #expect(underscoreBlocks == [.paragraph([.text(String(underscoreInput.dropLast()))])])
        #expect(elapsed < .seconds(2))
    }

    @Test func handlesBreaksEscapesAndCodeSpanEdges() {
        let markdown = """
        第一行  \n第二行\\\n第三行
        \\*字面\\* 和 \\\\ 和 ``code ` span`` 和 ``  padded  `` 和 `a
        b`
        """

        #expect(MarkdownParser.parse(markdown) == [
            .paragraph([
                .text("第一行"),
                .hardBreak,
                .text("第二行"),
                .hardBreak,
                .text("第三行"),
                .softBreak,
                .text("*字面* 和 \\ 和 "),
                .code("code ` span"),
                .text(" 和 "),
                .code(" padded "),
                .text(" 和 "),
                .code("a b"),
            ]),
        ])
    }

    @Test func parsesLinksWithTitlesAndParenthesizedDestinations() {
        let markdown = "[标题](https://example.com/a_(b) \"提示\") 和 [尖括号](<https://example.com/a b>)"

        #expect(MarkdownParser.parse(markdown) == [
            .paragraph([
                .link(
                    text: [.text("标题")],
                    destination: "https://example.com/a_(b)",
                    title: "提示"
                ),
                .text(" 和 "),
                .link(
                    text: [.text("尖括号")],
                    destination: "https://example.com/a%20b",
                    title: nil
                ),
            ]),
        ])
    }

    @Test func parsesAllHeadingLevelsAndTrailingHashes() {
        let markdown = """
        # H1
        ## H2
        ### H3
        #### H4
        ##### H5
        ###### H6
        ####### H7
        # 带闭合 ###
        """

        #expect(MarkdownParser.parse(markdown) == [
            .heading(level: 1, content: [.text("H1")]),
            .heading(level: 2, content: [.text("H2")]),
            .heading(level: 3, content: [.text("H3")]),
            .heading(level: 4, content: [.text("H4")]),
            .heading(level: 5, content: [.text("H5")]),
            .heading(level: 6, content: [.text("H6")]),
            .paragraph([.text("####### H7")]),
            .heading(level: 1, content: [.text("带闭合")]),
        ])
    }

    @Test func respectsOrderedListStartNumber() {
        let markdown = "3. 第三\n4. 第四"

        #expect(MarkdownParser.parse(markdown) == [
            .list(MarkdownList(kind: .ordered(start: 3), items: [
                MarkdownListItem(content: [.text("第三")], children: []),
                MarkdownListItem(content: [.text("第四")], children: []),
            ])),
        ])
    }

    @Test func parsesNestedListSubset() {
        let markdown = """
        - 父项
          - 子项一
          - 子项二
        1. 第一
           1. 子步骤
        2. 第二
        """

        #expect(MarkdownParser.parse(markdown) == [
            .list(MarkdownList(kind: .unordered, items: [
                MarkdownListItem(
                    content: [.text("父项")],
                    children: [
                        .list(MarkdownList(kind: .unordered, items: [
                            MarkdownListItem(content: [.text("子项一")], children: []),
                            MarkdownListItem(content: [.text("子项二")], children: []),
                        ])),
                    ]
                ),
            ])),
            .list(MarkdownList(kind: .ordered(start: 1), items: [
                MarkdownListItem(
                    content: [.text("第一")],
                    children: [
                        .list(MarkdownList(kind: .ordered(start: 1), items: [
                            MarkdownListItem(content: [.text("子步骤")], children: []),
                        ])),
                    ]
                ),
                MarkdownListItem(content: [.text("第二")], children: []),
            ])),
        ])
    }

    @Test func parsesFencedCodeVariantsAndUnclosedFences() {
        let markdown = """
        ```swift
        let x = 1
        ```
        ~~~
        let y = 2
        ~~~
        ~~~markdown
        ```swift
        let z = 3
        ```
        ~~~
        ```python extra tokens
        print("未闭合")
        """

        #expect(MarkdownParser.parse(markdown) == [
            .codeBlock(MarkdownCodeBlock(language: "swift", code: "let x = 1")),
            .codeBlock(MarkdownCodeBlock(language: nil, code: "let y = 2")),
            .codeBlock(MarkdownCodeBlock(
                language: "markdown",
                code: "```swift\nlet z = 3\n```"
            )),
            .codeBlock(MarkdownCodeBlock(
                language: "python",
                code: "print(\"未闭合\")"
            )),
        ])
    }

    @Test func keepsRawHTMLAsLiteralText() {
        let markdown = """
        <div class="note">
        **安全文本**
        <script>alert("x")</script>
        </div>
        """

        #expect(MarkdownParser.parse(markdown) == [
            .paragraph([
                .text("<div class=\"note\">"),
                .softBreak,
                .strong([.text("安全文本")]),
                .softBreak,
                .text("<script>alert(\"x\")</script>"),
                .softBreak,
                .text("</div>"),
            ]),
        ])
    }

    @Test func keepsInlineHTMLAsLiteralText() {
        let markdown = "前 <span class=\"x\">**后**</span> 尾"

        #expect(MarkdownParser.parse(markdown) == [
            .paragraph([
                .text("前 <span class=\"x\">"),
                .strong([.text("后")]),
                .text("</span> 尾"),
            ]),
        ])
    }

    @Test func parsesTablesAndNestedBlockquotes() {
        let markdown = """
        | 名称 | 值 |
        | --- | --- |
        | a | b |

        > 外层
        > > 内层
        """

        #expect(MarkdownParser.parse(markdown) == [
            .table(MarkdownTable(
                alignments: [nil, nil],
                header: [[.text("名称")], [.text("值")]],
                rows: [[[.text("a")], [.text("b")]]]
            )),
            .blockquote([
                .paragraph([.text("外层")]),
                .blockquote([
                    .paragraph([.text("内层")]),
                ]),
            ]),
        ])
    }

    @Test func degradesFootnotesAndTaskListsToReadableText() {
        let markdown = """
        脚注[^1]

        [^1]: 说明

        - [ ] 未完成
        - [x] 已完成
        """

        #expect(MarkdownParser.parse(markdown) == [
            .paragraph([.text("脚注[^1]")]),
            .paragraph([.text("[^1]: 说明")]),
            .list(MarkdownList(kind: .unordered, items: [
                MarkdownListItem(content: [.text("[ ] 未完成")], children: []),
                MarkdownListItem(content: [.text("[x] 已完成")], children: []),
            ])),
        ])
    }

    @Test func leavesFootnoteDefinitionsInsideCodeBlocksUntouched() {
        let markdown = """
        > ```
        > [^1]: 引用内代码

        - 项目
          ```
          [^1]: 列表内代码
          ```

        [^2]: 正文脚注
        """

        #expect(MarkdownParser.parse(markdown) == [
            .blockquote([
                .codeBlock(MarkdownCodeBlock(language: nil, code: "[^1]: 引用内代码")),
            ]),
            .list(MarkdownList(kind: .unordered, items: [
                MarkdownListItem(
                    content: [.text("项目")],
                    children: [
                        .codeBlock(MarkdownCodeBlock(language: nil, code: "[^1]: 列表内代码")),
                    ]
                ),
            ])),
            .paragraph([.text("[^2]: 正文脚注")]),
        ])
    }

    @Test func preservesLiteralPunctuationWithoutSmartReplacements() {
        let markdown = "\"直引号\" 和 '单引号' 和 -- 和 ... 和 (c)"

        #expect(MarkdownParser.parse(markdown) == [
            .paragraph([.text(markdown)]),
        ])
    }

    @Test func linkifiesBareURLsOutsideCodeAndExistingLinks() {
        let markdown = """
        https://example.com/a，见 https://example.com/b.
        `https://example.com/c`
        [https://example.com/d](https://example.com/e)

        ```text
        https://example.com/f
        ```
        """

        #expect(MarkdownParser.parse(markdown) == [
            .paragraph([
                .link(
                    text: [.text("https://example.com/a")],
                    destination: "https://example.com/a",
                    title: nil
                ),
                .text("，见 "),
                .link(
                    text: [.text("https://example.com/b")],
                    destination: "https://example.com/b",
                    title: nil
                ),
                .text("."),
                .softBreak,
                .code("https://example.com/c"),
                .softBreak,
                .link(
                    text: [.text("https://example.com/d")],
                    destination: "https://example.com/e",
                    title: nil
                ),
            ]),
            .codeBlock(MarkdownCodeBlock(language: "text", code: "https://example.com/f")),
        ])
    }

    @Test func fallsBackToPlainTextWhenNestingIsTooDeep() {
        let deepList = (0..<30)
            .map { String(repeating: "  ", count: $0) + "- 项目\($0)" }
            .joined(separator: "\n")

        #expect(MarkdownParser.parse(deepList) == [
            .paragraph([.text(deepList)]),
        ])
    }

    @Test func normalizesLineEndingsAndTrimsEmptyInput() {
        #expect(MarkdownParser.parse("") == [])
        #expect(MarkdownParser.parse(" \n\t\n") == [])
        #expect(MarkdownParser.parse("# 标题\r\n\r\n段落一\r段落二") == [
            .heading(level: 1, content: [.text("标题")]),
            .paragraph([.text("段落一"), .softBreak, .text("段落二")]),
        ])
    }

    @Test func repeatedParsingOfIncrementalTextIsStable() {
        let completed = """
        ## 更新

        - 已完成 **事项**
        - 下一项

        ```swift
        let value = 1
        ```
        """
        let heading = MarkdownBlock.heading(level: 2, content: [.text("更新")])
        let firstItem = MarkdownListItem(
            content: [.text("已完成 "), .strong([.text("事项")])],
            children: []
        )
        let secondItem = MarkdownListItem(content: [.text("下一项")], children: [])
        let prefixes = [
            "## 更新",
            "## 更新\n\n- 已完成 **事项**",
            "## 更新\n\n- 已完成 **事项**\n- 下一项",
            "## 更新\n\n- 已完成 **事项**\n- 下一项\n\n```swift\nlet value = 1",
            completed,
        ]
        let expected: [[MarkdownBlock]] = [
            [heading],
            [
                heading,
                .list(MarkdownList(kind: .unordered, items: [firstItem])),
            ],
            [
                heading,
                .list(MarkdownList(kind: .unordered, items: [firstItem, secondItem])),
            ],
            [
                heading,
                .list(MarkdownList(kind: .unordered, items: [firstItem, secondItem])),
                .codeBlock(MarkdownCodeBlock(language: "swift", code: "let value = 1")),
            ],
            [
                heading,
                .list(MarkdownList(kind: .unordered, items: [firstItem, secondItem])),
                .codeBlock(MarkdownCodeBlock(language: "swift", code: "let value = 1")),
            ],
        ]
        for (index, prefix) in prefixes.enumerated() {
            let first = MarkdownParser.parse(prefix)
            let second = MarkdownParser.parse(prefix)
            #expect(first == second)
            #expect(first == expected[index], "前缀 \(index) 的解析结构不应变化")
        }

        let unclosedFenceStart = "## 更新\n\n- 已完成 **事项**\n- 下一项\n\n```swift\n"
        let fenceBody = "let value = 1"
        for endIndex in 1...fenceBody.count {
            let code = String(fenceBody.prefix(endIndex))
            let blocks = MarkdownParser.parse(unclosedFenceStart + code)
            #expect(blocks == expected[2] + [
                .codeBlock(MarkdownCodeBlock(language: "swift", code: code)),
            ])
        }
    }
}
